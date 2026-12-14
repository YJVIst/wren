//! Hourly rollups of accepted reports. The short board timeline and its wire
//! format stay unchanged. Only the hour being updated normally needs a rewrite.
use crate::{
    core::{ApiError, ApiReply, ApiResult, App, Context, atomic_json, now, read_json},
    model::Node,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    fs,
    path::Path,
    time::Duration,
};

const DIR: &str = "weekly-metrics-v1";
const HOUR: i64 = 3600;
const KEYS: [&str; 8] = [
    "cpu", "memory", "disk", "latency", "download", "upload", "read", "write",
];

fn hour(at: i64) -> i64 {
    at.div_euclid(HOUR) * HOUR
}
fn window(at: i64) -> std::ops::RangeInclusive<i64> {
    hour(at) - 167 * HOUR..=hour(at)
}

#[derive(Clone, Copy, Default, Serialize, Deserialize)]
struct Stat {
    sum: f64,
    peak: f64,
    count: u32,
}
impl Stat {
    fn add(&mut self, value: Option<f64>) {
        if let Some(v) = value.filter(|v| v.is_finite() && *v >= 0.0) {
            self.count += 1;
            self.sum += v;
            self.peak = self.peak.max(v);
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
struct Bucket {
    first: i64,
    last: i64,
    private: bool,
    stats: [Stat; KEYS.len()],
}
type Rows = HashMap<String, Bucket>;

#[derive(Default)]
pub struct Store {
    hours: BTreeMap<i64, Rows>,
    dirty: BTreeSet<i64>,
}

fn percent(used: Option<f64>, total: f64) -> Option<f64> {
    used.filter(|_| total > 0.0)
        .map(|v| (v / total * 100.0).clamp(0.0, 100.0))
}

impl Store {
    pub fn record(&mut self, n: &Node, public_site: bool) {
        if n.demo || n.removing {
            return;
        }
        let p = &n.public;
        let at = n.last_seen;
        let key = hour(at);
        let rows = self.hours.entry(key).or_default();
        let b = if let Some(b) = rows.get_mut(&p.id) {
            b
        } else {
            rows.entry(p.id.clone()).or_insert_with(|| Bucket {
                first: at,
                last: at,
                private: false,
                stats: Default::default(),
            })
        };
        b.first = b.first.min(at);
        b.last = b.last.max(at);
        // Never publish a mixed bucket after an administrator enables visibility.
        b.private |= !n.visible || !public_site;
        let nic = p
            .network
            .iter()
            .find(|v| v.default)
            .or_else(|| p.network.first())
            .filter(|_| p.network_available);
        let disk = p.disk_rate_history.last();
        let usage = percent(
            p.disks.iter().map(|v| v.used).sum(),
            p.disks.iter().map(|v| v.total).sum(),
        );
        let metrics = [
            p.cpu,
            percent(p.memory.used, p.memory.total),
            usage,
            p.latency_ms
                .filter(|_| n.latency_at > 0 && at.abs_diff(n.latency_at) <= 15),
            nic.and_then(|v| v.rx_rate),
            nic.and_then(|v| v.tx_rate),
            disk.map(|pair| pair[0] as f64),
            disk.map(|pair| pair[1] as f64),
        ];
        for (stat, value) in b.stats.iter_mut().zip(metrics) {
            stat.add(value)
        }
        self.dirty.insert(key);
    }

    pub fn retain_nodes(&mut self, nodes: &[Node]) {
        let ids: HashSet<_> = nodes
            .iter()
            .filter(|n| !n.demo)
            .map(|n| n.public.id.as_str())
            .collect();
        for (&key, rows) in &mut self.hours {
            let len = rows.len();
            rows.retain(|id, _| ids.contains(id.as_str()));
            if rows.len() != len {
                self.dirty.insert(key);
            }
        }
    }

    pub fn load(dir: &Path, nodes: &[Node], at: i64) -> Self {
        let mut store = Self::default();
        let target = dir.join(DIR);
        let entries = match fs::read_dir(target) {
            Ok(entries) => entries,
            Err(e) => {
                if e.kind() != std::io::ErrorKind::NotFound {
                    eprintln!("Could not open weekly metrics directory")
                }
                return store;
            }
        };
        for entry in entries.flatten() {
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            let Some(key) = name
                .strip_suffix(".json")
                .and_then(|s| s.parse::<i64>().ok())
            else {
                continue;
            };
            if key < 0
                || key % HOUR != 0
                || name != format!("{key}.json")
                || !entry.file_type().is_ok_and(|t| t.is_file())
            {
                continue;
            }
            if !window(at).contains(&key) {
                store.dirty.insert(key);
                continue;
            }
            match read_json::<Rows>(&entry.path()) {
                Ok(mut rows) => {
                    rows.retain(|_, b| {
                        b.first >= key
                            && b.first <= b.last
                            && b.last < key + HOUR
                            && b.stats.iter().all(|s| {
                                s.count < 100_000_000
                                    && s.sum >= 0.0
                                    && s.sum <= 1e29
                                    && s.peak >= 0.0
                                    && s.peak <= 1e19
                            })
                    });
                    store.hours.insert(key, rows);
                }
                Err(_) => eprintln!("Ignoring unreadable weekly metrics hour {key}"),
            }
        }
        store.retain_nodes(nodes);
        store
    }

    fn checkpoint(&mut self, at: i64) -> Vec<(i64, Option<Rows>)> {
        self.hours.retain(|key, _| {
            if window(at).contains(key) {
                true
            } else {
                self.dirty.insert(*key);
                false
            }
        });
        std::mem::take(&mut self.dirty)
            .into_iter()
            .map(|key| {
                (
                    key,
                    self.hours
                        .get(&key)
                        .filter(|rows| !rows.is_empty())
                        .cloned(),
                )
            })
            .collect()
    }

    fn series(&self, id: &str, at: i64, admin: bool) -> Vec<(i64, Bucket)> {
        self.hours
            .range(window(at))
            .filter_map(|(&key, rows)| {
                rows.get(id)
                    .filter(|b| admin || !b.private)
                    .map(|b| (key, b.clone()))
            })
            .collect()
    }
}

fn flush(dir: &Path, changes: Vec<(i64, Option<Rows>)>) -> std::io::Result<()> {
    let target = dir.join(DIR);
    fs::create_dir_all(&target)?;
    for (key, rows) in changes {
        let path = target.join(format!("{key}.json"));
        if let Some(rows) = rows {
            atomic_json(&path, &rows)?
        } else if let Err(e) = fs::remove_file(path)
            && e.kind() != std::io::ErrorKind::NotFound
        {
            return Err(e);
        }
    }
    Ok(())
}

pub async fn persist(app: App) {
    let mut clock = tokio::time::interval(Duration::from_secs(60));
    clock.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        let stopping = tokio::select! {_=app.0.stop.cancelled()=>true,_=clock.tick()=>false};
        let changes = app.lock().weekly.checkpoint(now());
        if !changes.is_empty() {
            let keys: Vec<_> = changes.iter().map(|(key, _)| *key).collect();
            let dir = app.0.dir.clone();
            if !matches!(
                tokio::task::spawn_blocking(move || flush(&dir, changes)).await,
                Ok(Ok(()))
            ) {
                eprintln!("Could not checkpoint weekly metrics");
                app.lock().weekly.dirty.extend(keys);
            }
        }
        if stopping {
            break;
        }
    }
}

pub fn reply(app: &App, c: &Context, id: &str, admin: bool) -> ApiResult<ApiReply> {
    let at = now();
    let rows = {
        let mut i = app.lock();
        crate::board_stream::authorize(app, &mut i, c, admin)?;
        let node = i
            .data
            .nodes
            .iter()
            .find(|n| n.public.id == id && !n.removing && (admin || n.visible))
            .ok_or_else(|| ApiError::new(404, "服务器不存在"))?;
        if node.demo {
            Vec::new()
        } else {
            i.weekly.series(id, at, admin)
        }
    };
    // Keep serialization out of the global controller lock.
    let hours: Vec<_> = rows
        .into_iter()
        .map(|(key, b)| {
            let mut item = json!({"at":key,"first":b.first,"last":b.last});
            for (name, s) in KEYS.into_iter().zip(b.stats) {
                if s.count > 0 {
                    item[name] = json!([s.sum / f64::from(s.count), s.peak, s.count]);
                }
            }
            item
        })
        .collect();
    Ok(ApiReply::ok(json!({"nodeId":id,"asOf":at,"hours":hours})))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::token;
    use crate::model::{Auth, Data, Disk, Resource};
    use vistart_probe_agent::wire::NetworkInterface;
    fn node(id: &str, at: i64) -> Node {
        let mut n = Node {
            visible: true,
            last_seen: at,
            ..Default::default()
        };
        n.public.id = id.into();
        n.public.cpu = Some(0.0);
        n
    }

    #[test]
    fn valid_zero_missing_fields_and_default_route_are_separate() {
        let mut n = node("a", 3607);
        let mut store = Store::default();
        store.record(&n, true);
        let p = &mut n.public;
        p.cpu = Some(80.0);
        p.memory = Resource {
            used: Some(3.),
            total: 4.,
        };
        p.disks = vec![
            Disk {
                used: Some(0.),
                total: 1.,
                ..Default::default()
            },
            Disk {
                used: Some(1.),
                total: 3.,
                ..Default::default()
            },
        ];
        p.network_available = true;
        p.network = vec![NetworkInterface {
            name: "test".into(),
            default: false,
            state: "up".into(),
            r#virtual: true,
            rx_bytes: 0,
            tx_bytes: 0,
            rx_rate: Some(99.),
            tx_rate: None,
        }];
        let mut main = p.network[0].clone();
        main.default = true;
        main.rx_rate = Some(0.);
        main.tx_rate = Some(46.);
        p.network.push(main);
        p.set_disk_rates(Some([17, 0]));
        p.latency_ms = Some(20.);
        n.latency_at = 3400;
        store.record(&n, true);
        let b = &store.series("a", 3607, false)[0].1;
        assert_eq!(b.stats.map(|v| v.count), [2, 1, 1, 0, 1, 1, 1, 1]);
        assert_eq!(
            b.stats.map(|v| v.peak),
            [80., 75., 25., 0., 0., 46., 17., 0.]
        );
        assert_eq!(b.stats[0].sum / 2., 40.);
        n.demo = true;
        store.record(&n, true);
        assert_eq!(store.series("a", 3607, true)[0].1.stats[0].count, 2);
    }

    #[test]
    fn restart_sparse_retention_and_deletion() {
        let dir = std::env::temp_dir().join(format!("wren-week-{}", token()));
        let mut s = Store::default();
        let at = 200 * HOUR + 50;
        for h in [167, 166, 2, 0] {
            s.record(&node("a", at - h * HOUR), true);
        }
        s.record(&node("b", at), true);
        flush(&dir, s.checkpoint(at)).unwrap();
        assert!(s.checkpoint(at).is_empty());
        let next = at + HOUR;
        fs::write(
            dir.join(DIR).join(format!("{}.json", hour(at) - HOUR)),
            b"{",
        )
        .unwrap();
        let mut restored = Store::load(&dir, &[node("a", next), node("b", next)], next);
        let keys: Vec<_> = restored
            .series("a", next, false)
            .into_iter()
            .map(|(key, _)| key)
            .collect();
        assert_eq!(keys, [34 * HOUR, 198 * HOUR, 200 * HOUR]);
        assert_eq!(restored.series("b", next, false).len(), 1);
        restored.retain_nodes(&[node("a", next)]);
        flush(&dir, restored.checkpoint(next)).unwrap();
        assert!(!dir.join(DIR).join(format!("{}.json", 33 * HOUR)).exists());
        let loaded = Store::load(&dir, &[node("a", next), node("b", next)], next);
        assert!(loaded.series("b", next, true).is_empty());
        assert_eq!(loaded.series("a", next, true).len(), 3);
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn board_access_and_private_hours() {
        let dir = std::env::temp_dir().join(format!("wren-history-{}", token()));
        fs::create_dir(&dir).unwrap();
        atomic_json(
            &dir.join("auth.json"),
            &Auth {
                version: token(),
                ..Default::default()
            },
        )
        .unwrap();
        let at = now();
        let a = node("alpha", at);
        let mut b = node("beta", at);
        b.visible = false;
        b.notes = "internal".into();
        let mut data = Data {
            schema: 2,
            nodes: vec![a.clone(), b.clone()],
            ..Default::default()
        };
        data.site.public = true;
        atomic_json(&dir.join("nodes.json"), &data).unwrap();
        let app = App::new(dir.clone(), "https://metrics.test".into(), false).unwrap();
        let mut c = Context::new(
            "GET",
            "/api/public/history/alpha",
            Default::default(),
            "127.0.0.1:1234".parse().unwrap(),
            &app.0.origin,
        );
        {
            let mut i = app.lock();
            i.weekly.record(&a, true);
            i.weekly.record(&b, true);
            i.weekly.record(&node("alpha", at - HOUR), false);
            i.weekly.record(&node("alpha", at - HOUR), true);
        }
        let result = reply(&app, &c, "alpha", false).unwrap().value;
        assert_eq!(result["hours"].as_array().unwrap().len(), 1);
        assert_eq!(result["hours"][0]["cpu"], json!([0., 0., 1]));
        assert!(result["hours"][0].get("memory").is_none());
        for id in ["beta", "unknown"] {
            assert_eq!(reply(&app, &c, id, false).err().unwrap().status, 404);
        }
        assert_eq!(reply(&app, &c, "alpha", true).err().unwrap().status, 401);
        app.lock().data.site.public = false;
        assert_eq!(reply(&app, &c, "alpha", false).err().unwrap().status, 403);
        c.sid = app.lock().new_session("", true).unwrap().id;
        let result = reply(&app, &c, "beta", true).unwrap().value;
        assert!(!result.to_string().contains("internal"));
        assert_eq!(result["hours"].as_array().unwrap().len(), 1);
        assert_eq!(
            reply(&app, &c, "alpha", true).unwrap().value["hours"]
                .as_array()
                .unwrap()
                .len(),
            2
        );
        app.lock().data.nodes[0].removing = true;
        assert_eq!(reply(&app, &c, "alpha", true).err().unwrap().status, 404);
        fs::remove_dir_all(dir).unwrap();
    }
}
