#[path = "board_samples.rs"]
mod samples;
use crate::core::*;
use axum::{
    body::Bytes,
    extract::ws::{Message, Utf8Bytes, WebSocket, WebSocketUpgrade},
    http::HeaderValue,
    response::{IntoResponse, Response, Sse, sse::Event},
};
use futures_util::stream;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    convert::Infallible,
    sync::{Arc, OnceLock},
    time::Duration,
};

fn snapshot(i: &mut Inner, admin: bool) -> ApiResult<Arc<[u8]>> {
    if admin {
        if i.admin_cache.as_ref().is_none_or(|(at, _)| *at != now()) {
            let list = crate::server_management::list(i);
            let raw=serde_json::to_vec(&json!({"nodes":list,"site":i.data.site,"preview":i.data.preview,"themeRevision":i.data.theme.revision})).map_err(|_|ApiError::internal())?;
            i.admin_cache = Some((now(), Arc::from(raw)));
        }
        return Ok(i.admin_cache.as_ref().unwrap().1.clone());
    }
    if i.cache.as_ref().is_none_or(|(at, _)| *at != now()) {
        #[derive(serde::Serialize)]
        struct BoardNode<'a> {
            #[serde(flatten)]
            node: &'a crate::model::PublicNode,
            #[serde(rename = "resourceAlerts", skip_serializing_if = "Vec::is_empty")]
            alerts: Vec<crate::alerts::Kind>,
            demo: bool,
        }
        #[derive(serde::Serialize)]
        struct Board<'a> {
            nodes: Vec<BoardNode<'a>>,
            site: &'a crate::model::Site,
            preview: bool,
            #[serde(rename = "themeRevision")]
            theme_revision: &'a str,
        }
        let board = Board {
            nodes: i
                .data
                .nodes
                .iter()
                .filter(|n| n.visible && !n.removing)
                .map(|n| BoardNode {
                    node: &n.public,
                    alerts: n.monitor.categories(),
                    demo: n.demo,
                })
                .collect(),
            site: &i.data.site,
            preview: i.data.preview,
            theme_revision: &i.data.theme.revision,
        };
        let raw = serde_json::to_vec(&board).map_err(|_| ApiError::internal())?;
        i.cache = Some((now(), Arc::from(raw)));
    }
    Ok(i.cache.as_ref().unwrap().1.clone())
}

pub(crate) fn authorize(app: &App, i: &mut Inner, c: &Context, admin: bool) -> ApiResult<()> {
    if admin {
        app.guard(i, c, true, false)?;
    } else if !i.data.site.public && !i.session(&c.sid).is_some_and(|s| s.auth) {
        return Err(ApiError::new(403, "此看板暂未公开"));
    }
    Ok(())
}
pub fn json_reply(app: &App, i: &mut Inner, c: &Context, admin: bool) -> ApiResult<ApiReply> {
    authorize(app, i, c, admin)?;
    let mut reply = ApiReply::ok(Value::Null);
    reply.raw = Some(snapshot(i, admin)?);
    Ok(reply)
}

struct BoardFrame {
    kind: &'static str,
    data: Bytes,
    wire: OnceLock<Utf8Bytes>,
}

impl BoardFrame {
    fn new(kind: &'static str, data: impl Into<Bytes>) -> Arc<Self> {
        Arc::new(Self {
            kind,
            data: data.into(),
            wire: OnceLock::new(),
        })
    }

    fn json(&self) -> &str {
        // Only the controller's own JSON encoder supplies these payloads.
        std::str::from_utf8(&self.data).expect("serialized board JSON is UTF-8")
    }

    fn socket_message(&self) -> Message {
        let text = self
            .wire
            .get_or_init(|| format!(r#"["{}",{}]"#, self.kind, self.json()).into());
        Message::Text(text.clone())
    }
}

// Each audience shares one encoded delta per snapshot; an out-of-date subscriber
// gets the current snapshot directly without accumulating an event backlog.
#[derive(Default)]
pub struct Feed {
    raw: Option<Arc<[u8]>>,
    board: Value,
    revision: u64,
    delta: Option<Arc<BoardFrame>>,
    snapshot: Option<Arc<BoardFrame>>,
}

fn row_id(row: &Value) -> &str {
    row.get("id")
        .or_else(|| row.get("public")?.get("id"))
        .and_then(Value::as_str)
        .expect("serialized board node id")
}
fn edits(old: &Value, new: &Value, path: &mut Vec<String>, out: &mut Vec<Value>) {
    if old == new {
        return;
    }
    if let (Some(a), Some(b)) = (old.as_object(), new.as_object()) {
        for key in a.keys().filter(|k| !b.contains_key(*k)) {
            path.push(key.clone());
            out.push(json!([path]));
            path.pop();
        }
        for (key, value) in b {
            path.push(key.clone());
            if let Some(before) = a.get(key) {
                edits(before, value, path, out);
            } else {
                out.push(json!([path, value]));
            }
            path.pop();
        }
    } else {
        out.push(json!([path, new]));
    }
}
fn delta(old: &Value, new: &Value, admin: bool, compact: bool) -> Option<Value> {
    let previous = old["nodes"].as_array()?;
    let current = new["nodes"].as_array()?;
    let before: HashMap<_, _> = previous.iter().map(|n| (row_id(n), n)).collect();
    let order: Vec<_> = current.iter().map(row_id).collect();
    let mut d = json!({});
    if !previous.iter().map(row_id).eq(order.iter().copied()) {
        d["order"] = json!(order);
    }
    let mut patch = Vec::new();
    let mut put = Vec::new();
    for node in current {
        let id = row_id(node);
        if let Some(old) = before.get(id) {
            let mut ops = Vec::new();
            edits(old, node, &mut Vec::new(), &mut ops);
            if compact {
                samples::compact(&mut ops, old, node, admin);
            }
            if !ops.is_empty() {
                patch.push(json!([id, ops]));
            }
        } else {
            put.push(node);
        }
    }
    if !patch.is_empty() {
        d["patch"] = json!(patch);
    }
    if !put.is_empty() {
        d["put"] = json!(put);
    }
    for key in ["site", "preview", "themeRevision"] {
        if old[key] != new[key] {
            d[key] = new[key].clone();
        }
    }
    (!d.as_object()?.is_empty()).then_some(d)
}
impl Feed {
    fn event(
        &mut self,
        raw: Arc<[u8]>,
        seen: &mut u64,
        admin: bool,
        compact: bool,
    ) -> ApiResult<Option<Arc<BoardFrame>>> {
        if !self.raw.as_ref().is_some_and(|r| Arc::ptr_eq(r, &raw)) {
            if self.raw.as_deref() != Some(raw.as_ref()) {
                let mut board: Value =
                    serde_json::from_slice(&raw).map_err(|_| ApiError::internal())?;
                // The management list stamps every row with the same inspection
                // time. Send that clock once with a real change.
                let mut checked_at = None;
                if admin && let Some(rows) = board["nodes"].as_array_mut() {
                    for row in rows {
                        if let Some(health) = row["health"].as_object_mut() {
                            checked_at = health.remove("checkedAt");
                        }
                    }
                }
                let mut change = delta(&self.board, &board, admin, compact);
                if let (Some(change), Some(at)) = (&mut change, checked_at) {
                    change["checkedAt"] = at;
                }
                if self.revision == 0 || change.is_some() {
                    self.revision += 1;
                    self.delta = change.map(|d| BoardFrame::new("delta", d.to_string()));
                }
                self.board = board;
            }
            self.snapshot = None;
            self.raw = Some(raw.clone());
        }
        if *seen == self.revision {
            return Ok(None);
        }
        let incremental = *seen > 0 && *seen + 1 == self.revision;
        *seen = self.revision;
        if incremental && let Some(delta) = &self.delta {
            return Ok(Some(delta.clone()));
        }
        let event = self
            .snapshot
            .get_or_insert_with(|| BoardFrame::new("snapshot", Bytes::from_owner(raw)))
            .clone();
        Ok(Some(event))
    }
}
struct Subscriber {
    app: App,
    context: Context,
    admin: bool,
    compact: bool,
    revision: u64,
    last_send: std::time::Instant,
    closed: bool,
    clock: tokio::time::Interval,
}
impl Drop for Subscriber {
    fn drop(&mut self) {
        let mut i = self.app.lock();
        if let Some(count) = i.board_clients.get_mut(&self.context.ip) {
            *count -= 1;
            if *count == 0 {
                i.board_clients.remove(&self.context.ip);
            }
        }
    }
}
impl Subscriber {
    fn next(&mut self) -> ApiResult<Option<Arc<BoardFrame>>> {
        let mut i = self.app.lock();
        authorize(&self.app, &mut i, &self.context, self.admin)?;
        let cache = if self.admin { &i.admin_cache } else { &i.cache };
        if cache.as_ref().is_none_or(|(at, _)| *at != now()) {
            i.expire_nodes();
        }
        let raw = snapshot(&mut i, self.admin)?;
        i.board_feeds[usize::from(self.admin) * 2 + usize::from(self.compact)].event(
            raw,
            &mut self.revision,
            self.admin,
            self.compact,
        )
    }
}
fn subscribe(app: &App, c: &Context, compact: bool) -> ApiResult<Subscriber> {
    if c.method != "GET" {
        return Err(ApiError::new(405, "请求方法不正确"));
    }
    if app.0.php_gateway && !app.gateway(c)
        || c.header("Sec-Fetch-Site") == "cross-site"
        || !c.header("Origin").is_empty() && c.header("Origin") != app.0.origin
    {
        return Err(ApiError::new(403, "实时连接来源无效"));
    }
    let admin = c.path.starts_with("/api/admin/");
    {
        let mut i = app.lock();
        i.request(&format!("board-stream:{}", c.ip), 60)?;
        authorize(app, &mut i, c, admin)?;
        // Ordinary requests and Agent upgrades share 256 connection slots.
        if i.board_clients.values().sum::<usize>() >= 128
            || i.board_clients.get(&c.ip).copied().unwrap_or(0) >= 16
        {
            return Err(ApiError::rate("实时连接暂满", 5));
        }
        *i.board_clients.entry(c.ip.clone()).or_default() += 1;
    }
    let mut clock = tokio::time::interval(Duration::from_secs(1));
    clock.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    Ok(Subscriber {
        app: app.clone(),
        context: c.clone(),
        admin,
        compact,
        revision: 0,
        last_send: std::time::Instant::now(),
        closed: false,
        clock,
    })
}

impl Subscriber {
    fn update(&mut self) -> Option<Arc<BoardFrame>> {
        let frame = match self.next() {
            Ok(Some(frame)) => frame,
            Ok(None) if self.last_send.elapsed() >= Duration::from_secs(10) => {
                BoardFrame::new("ping", "1")
            }
            Ok(None) => return None,
            Err(e) => {
                self.closed = true;
                BoardFrame::new(
                    "denied",
                    json!({"status":e.status,"error":e.message}).to_string(),
                )
            }
        };
        self.last_send = std::time::Instant::now();
        Some(frame)
    }
}

pub fn open(app: &App, c: &Context, compact: bool) -> ApiResult<Response> {
    let events = stream::unfold(subscribe(app, c, compact)?, |mut s| async move {
        while !s.closed {
            tokio::select! {_=s.app.0.stop.cancelled()=>return None,_=s.clock.tick()=>{}}
            if let Some(frame) = s.update() {
                return Some((
                    Ok::<_, Infallible>(Event::default().event(frame.kind).data(frame.json())),
                    s,
                ));
            }
        }
        None
    });
    let mut r = Sse::new(events).into_response();
    r.headers_mut()
        .insert("X-Accel-Buffering", HeaderValue::from_static("no"));
    r.headers_mut().insert(
        "Cache-Control",
        HeaderValue::from_static("private, no-store, no-transform"),
    );
    Ok(r)
}

pub fn open_socket(app: &App, c: &Context, upgrade: WebSocketUpgrade) -> ApiResult<Response> {
    if !app.0.origin.starts_with("https://")
        || !c.remote.ip().is_loopback()
        || c.header("Origin") != app.0.origin
    {
        return Err(ApiError::new(403, "看板连接需要同源 HTTPS 反向代理"));
    }
    let subscriber = subscribe(app, c, true)?;
    Ok(upgrade
        .read_buffer_size(4096)
        .write_buffer_size(0)
        .max_message_size(1024)
        .max_frame_size(1024)
        .on_upgrade(move |socket| serve_socket(socket, subscriber)))
}

async fn serve_socket(mut socket: WebSocket, mut subscriber: Subscriber) {
    let stop = subscriber.app.0.stop.clone();
    while !subscriber.closed {
        tokio::select! {
            _ = stop.cancelled() => break,
            _ = subscriber.clock.tick() => {
                if let Some(frame) = subscriber.update()
                    && !matches!(tokio::time::timeout(Duration::from_secs(5), socket.send(frame.socket_message())).await, Ok(Ok(()))) {
                    break;
                }
            }
            input = socket.recv() => match input {
                Some(Ok(Message::Pong(_) | Message::Ping(_))) => {},
                _ => break,
            }
        }
    }
    let _ = tokio::time::timeout(Duration::from_secs(1), socket.send(Message::Close(None))).await;
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn updates_include_removal_order_null_and_nested_changes() {
        let before = json!({"nodes":[{"id":"a","info":{"v":5,"old":0}},{"id":"b"}],"preview":true});
        let after = json!({"nodes":[{"id":"c"},{"id":"a","info":{"v":null}}],"preview":false});
        let out = delta(&before, &after, false, false).unwrap();
        assert_eq!(out["order"], json!(["c", "a"]));
        assert_eq!(out["put"], json!([{"id":"c"}]));
        assert_eq!(
            out["patch"],
            json!([["a", [[["info", "old"]], [["info", "v"], null]]]])
        );
        assert_eq!(out["preview"], false);
        assert!(delta(&after, &after, false, false).is_none());
    }
    #[test]
    fn management_clock_alone_does_not_produce_an_update() {
        let mut feed = Feed::default();
        let mut seen = 0;
        for at in 1..4 {
            let raw =
                json!({"nodes":[{"public":{"id":"x"},"health":{"checkedAt":at}}]}).to_string();
            let next = feed
                .event(Arc::from(raw.as_bytes()), &mut seen, true, true)
                .unwrap();
            assert_eq!(next.is_some(), at == 1);
        }
        assert_eq!(seen, 1);
    }
    #[tokio::test]
    async fn stream_rechecks_access_and_releases_its_slot_on_disconnect() {
        use crate::model::{Auth, Data, Node};
        use futures_util::StreamExt;
        let dir = std::env::temp_dir().join(format!("wren-board-stream-{}", token()));
        std::fs::create_dir(&dir).unwrap();
        atomic_json(
            &dir.join("auth.json"),
            &Auth {
                version: token(),
                ..Default::default()
            },
        )
        .unwrap();
        let mut data = Data {
            schema: 2,
            ..Default::default()
        };
        data.site.public = true;
        for id in ["visible", "hidden"] {
            let mut n = Node::default();
            n.public.id = id.into();
            n.visible = id == "visible";
            n.notes = "private test annotation".into();
            data.nodes.push(n);
        }
        atomic_json(&dir.join("nodes.json"), &data).unwrap();
        let app = App::new(dir.clone(), "https://stream.test".into(), false).unwrap();
        let mut c = Context::new(
            "GET",
            "/api/public/board-stream",
            Default::default(),
            "127.0.0.1:1234".parse().unwrap(),
            &app.0.origin,
        );
        let mut guest = open(&app, &c, true).unwrap().into_body().into_data_stream();
        let first = guest.next().await.unwrap().unwrap();
        let text = std::str::from_utf8(&first).unwrap();
        assert!(text.contains("snapshot") && text.contains("visible"));
        assert!(!text.contains("private test annotation") && !text.contains(r#""id":"hidden""#));
        c.path = "/api/admin/board-stream".into();
        assert_eq!(open(&app, &c, true).unwrap_err().status, 401);
        c.sid = app.lock().new_session("", true).unwrap().id;
        let mut privileged = open(&app, &c, true).unwrap().into_body().into_data_stream();
        let first = privileged.next().await.unwrap().unwrap();
        assert!(
            std::str::from_utf8(&first)
                .unwrap()
                .contains("private test annotation")
        );
        {
            let mut i = app.lock();
            i.data.site.public = false;
            i.revoke(&c.sid);
        }
        for stream in [&mut guest, &mut privileged] {
            let frame = stream.next().await.unwrap().unwrap();
            assert!(
                std::str::from_utf8(&frame)
                    .unwrap()
                    .contains("event: denied")
            );
            assert!(stream.next().await.is_none());
        }
        assert!(app.lock().board_clients.is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
