use crate::{core::*, model::*};
use jiff::{Timestamp, tz::Offset};
use serde::Deserialize;
use serde_json::{Value, json};
#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
struct NodeInput {
    group: Option<String>,
    pinned: Option<bool>,
    notes: Option<String>,
    provider_name: Option<String>,
    #[serde(rename = "providerURL")]
    provider_url: Option<String>,
    expires_at: Option<String>,
    renewal_cycle: Option<crate::billing::RenewalCycle>,
    renewal_amount: Option<String>,
    renewal_currency: Option<String>,
    notify_renewal: Option<bool>,
    renewal_version: String,
    name: String,
    ip: String,
    port: i64,
    username: String,
    password: zeroize::Zeroizing<String>,
    country: String,
    city: String,
    code: String,
    visible: bool,
}
#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
struct RenewalInput {
    next_expires_at: Option<String>,
    action: String,
    version: String,
    expires_at: String,
}
#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
struct SiteInput {
    name: String,
    public: bool,
    #[serde(rename = "refreshSeconds")]
    _legacy_interval: Option<i64>,
}
#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct CommandInput {
    name: String,
    script: String,
}
pub fn zone() -> Offset {
    Offset::constant(8)
}
pub fn renewal_day(value: &str) -> String {
    value
        .parse::<Timestamp>()
        .map(|ts| zone().to_datetime(ts).date().to_string())
        .unwrap_or_default()
}
pub fn renewal_due(n: &Node, at: i64) -> bool {
    if !n.notify_renewal || n.demo {
        return false;
    }
    let Ok(expiry) = n.expires_at.parse::<Timestamp>() else {
        return false;
    };
    let midnight = zone().to_datetime(expiry).date().at(0, 0, 0, 0);
    zone()
        .to_timestamp(midnight)
        .is_ok_and(|start| at >= start.as_second() - 3 * 86400)
}
pub fn admin_node(n: &Node) -> Value {
    let mut v = serde_json::to_value(n).expect("node serializable");
    let categories = n.monitor.categories();
    if !categories.is_empty() {
        v["public"]["resourceAlerts"] = json!(categories)
    }
    n.monitor.admin(&mut v);
    v["renewalDue"] = json!(renewal_due(n, now()));
    v["renewalDay"] = json!(renewal_day(&n.expires_at));
    v["renewalCycleLabel"] = json!(n.renewal_cycle.label());
    v["nextRenewalExpiry"] = json!(crate::billing::next_expiry(n).ok());
    v
}
// Jiff represents a leap second as :59. Keep the explicit RFC 3339 label
// when normalizing an expiry that already carries it.
pub fn expiry_utc(ts: Timestamp, source: &str) -> String {
    if source.get(17..19) == Some("60") {
        ts.strftime("%Y-%m-%dT%H:%M:60Z").to_string()
    } else {
        format!("{ts:.0}")
    }
}
fn expiry(s: &str) -> Option<String> {
    let s = s.trim();
    if s.is_empty() {
        return Some(String::new());
    }
    // Keep the API's RFC 3339 shape and the year in the submitted offset.
    // Jiff also accepts shorter ISO dates and zone annotations.
    let bytes = s.as_bytes();
    if bytes.len() < 20
        || bytes[4] != b'-'
        || bytes[7] != b'-'
        || !matches!(bytes[10], b'T' | b't' | b' ')
        || bytes[13] != b':'
        || bytes[16] != b':'
        || !(2000..=2199).contains(&s.get(..4)?.parse::<u16>().ok()?)
    {
        return None;
    }
    let offset_start = if s.ends_with(['Z', 'z']) {
        s.len() - 1
    } else {
        let start = s.len().checked_sub(6)?;
        let offset = &bytes[start..];
        if !matches!(offset[0], b'+' | b'-')
            || offset[3] != b':'
            || &offset[1..3] > b"23".as_slice()
        {
            return None;
        }
        start
    };
    let fraction = s.get(19..offset_start)?;
    if !fraction.is_empty()
        && !(fraction.starts_with('.')
            && fraction.len() > 1
            && fraction[1..].bytes().all(|b| b.is_ascii_digit()))
    {
        return None;
    }
    // Expiries are stored with whole-second precision.
    let timestamp = format!("{}{}", s.get(..19)?, s.get(offset_start..)?)
        .parse::<Timestamp>()
        .ok()?;
    Some(expiry_utc(timestamp, s))
}
pub fn safe_provider_url(s: &str) -> bool {
    if s.is_empty() {
        return true;
    }
    if s.len() > 2048 || !valid_text(s, 2048) || s.contains(['\\', ' ', '\t', '\r', '\n']) {
        return false;
    }
    reqwest::Url::parse(s).is_ok_and(|u| {
        ["http", "https"].contains(&u.scheme())
            && u.host_str().is_some()
            && u.username().is_empty()
            && u.password().is_none()
    })
}
fn lease(n: &mut Node, v: &NodeInput, editing: bool) -> ApiResult<()> {
    if let Some(s) = &v.provider_name {
        n.provider_name = s.trim().into();
    }
    if let Some(s) = &v.provider_url {
        n.provider_url = s.trim().into();
    }
    if (!n.provider_name.is_empty() && !valid_text(&n.provider_name, 100))
        || !safe_provider_url(&n.provider_url)
    {
        return Err(ApiError::new(
            400,
            "请检查供应商名称与站点，站点需使用 http:// 或 https://",
        ));
    }
    let old = (
        n.expires_at.clone(),
        n.notify_renewal,
        n.renewal_cycle.clone(),
        n.renewal_amount.clone(),
        n.renewal_currency.clone(),
    );
    if editing
        && (v.expires_at.is_some()
            || v.notify_renewal.is_some()
            || v.renewal_cycle.is_some()
            || v.renewal_amount.is_some()
            || v.renewal_currency.is_some())
        && !n.expires_at.is_empty()
        && v.renewal_version != n.renewal_version
    {
        return Err(ApiError::new(409, "到期信息已更新，请重新打开编辑页面"));
    }
    if let Some(s) = &v.expires_at {
        n.expires_at = expiry(s).ok_or_else(|| ApiError::new(400, "到期时间格式不正确"))?;
    }
    if let Some(b) = v.notify_renewal {
        n.notify_renewal = b;
    }
    if let Some(cycle) = &v.renewal_cycle {
        if !cycle.valid() {
            return Err(ApiError::new(400, "续费周期为 1–120 个月或 1–3650 天"));
        }
        n.renewal_cycle = cycle.clone();
    }
    if let Some(currency) = &v.renewal_currency {
        if crate::billing::precision(currency).is_none() {
            return Err(ApiError::new(400, "请选择支持的币种"));
        }
        n.renewal_currency = currency.clone();
    }
    if let Some(amount) = &v.renewal_amount {
        n.renewal_amount = amount.trim().into();
    }
    if !n.renewal_amount.is_empty() {
        let value = crate::billing::minor(&n.renewal_amount, &n.renewal_currency)
            .ok_or_else(|| ApiError::new(400, "续费金额不正确，请检查金额范围及币种小数位数"))?;
        n.renewal_amount = crate::billing::decimal(value, &n.renewal_currency);
    }
    if old.0 != n.expires_at || old.2 != n.renewal_cycle || n.renewal_anchor_day == 0 {
        n.renewal_anchor_day = crate::billing::date_anchor(&n.expires_at);
    }
    if n.notify_renewal && n.expires_at.is_empty() {
        return Err(ApiError::new(400, "启用续费提醒前请填写到期时间"));
    }
    if old
        != (
            n.expires_at.clone(),
            n.notify_renewal,
            n.renewal_cycle.clone(),
            n.renewal_amount.clone(),
            n.renewal_currency.clone(),
        )
        || (!n.expires_at.is_empty() && n.renewal_version.is_empty())
    {
        n.renewal_version = token()[..32].into();
    }
    Ok(())
}
pub fn save_node(
    app: &App,
    i: &mut Inner,
    c: &Context,
    id: &str,
    body: &[u8],
) -> ApiResult<ApiReply> {
    app.guard(i, c, true, true)?;
    let mut v: NodeInput = decode(body)?;
    v.name = v.name.trim().into();
    v.ip = crate::ssh_address::normalize(&v.ip)
        .ok_or_else(|| ApiError::new(400, "请填写有效的 SSH 域名或 IP 地址"))?;
    if !valid_text(&v.name, 80)
        || !(1..=65535).contains(&v.port)
        || !username(&v.username)
        || v.password.len() > 256
        || v.password.contains('\0')
    {
        return Err(ApiError::new(
            400,
            "请检查服务器名称、SSH 地址、端口和用户名",
        ));
    }
    if v.country.is_empty() {
        v.country = "待识别".into()
    }
    if v.city.is_empty() {
        v.city = "待识别".into()
    }
    if v.code.is_empty() {
        v.code = "OTHER".into()
    }
    if (v.code != "OTHER"
        && (v.code.len() != 2
            || !v.code.bytes().all(|b| b.is_ascii_uppercase())
            || country_code(&v.code) == "OTHER"))
        || !valid_text(&v.country, 80)
        || !valid_text(&v.city, 40)
    {
        return Err(ApiError::new(400, "地区格式不正确"));
    }
    if id.is_empty() && i.data.nodes.len() >= MAX_NODES {
        return Err(ApiError::new(409, "当前最多管理 1000 台服务器"));
    }
    let index = i.data.nodes.iter().position(|n| n.public.id == id);
    if !id.is_empty() && index.is_none() {
        return Err(ApiError::new(404, "服务器不存在"));
    }
    if i.data
        .nodes
        .iter()
        .any(|n| n.public.id != id && n.ip == v.ip && n.port == v.port)
    {
        return Err(ApiError::new(409, "该 SSH 地址已存在，请编辑原节点"));
    }
    if index.is_some_and(|k| i.data.nodes[k].removing) {
        return Err(ApiError::new(409, "节点正在清理"));
    }
    let mut n = if let Some(index) = index {
        i.data.nodes[index].clone()
    } else {
        Node {
            public: PublicNode {
                id: token()[..20].into(),
                pending: true,
                cpu_model: "等待 Agent 上报".into(),
                arch: "待上报".into(),
                system: "待上报".into(),
                ..Default::default()
            },
            ..Default::default()
        }
    };
    let restricted_change = n.port != v.port
        || n.username != v.username
        || (n.ip != v.ip && v.ip.parse::<std::net::IpAddr>().is_ok());
    if restricted_change
        && !id.is_empty()
        && i.data
            .secrets
            .get(id)
            .is_some_and(|s| !s.ssh_key.is_empty())
    {
        return Err(ApiError::new(
            409,
            "已接入节点可以改用 SSH 域名，请保留原端口和用户名",
        ));
    }
    lease(&mut n, &v, !id.is_empty())?;
    if let Some(group) = &v.group {
        let group = group.trim();
        if !group.is_empty() && !valid_text(group, 40) {
            return Err(ApiError::new(400, "分组最多 40 个字符"));
        }
        n.public.group = group.into();
    }
    if let Some(pinned) = v.pinned {
        n.public.pinned = pinned;
    }
    if let Some(notes) = &v.notes {
        if notes.chars().count() > 2000
            || notes
                .chars()
                .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
        {
            return Err(ApiError::new(
                400,
                "备注最多 2000 个字符，不能包含特殊控制字符",
            ));
        }
        n.notes = notes.trim().into();
    }
    if id.is_empty() {
        n.public.order = i
            .data
            .nodes
            .iter()
            .map(|n| n.public.order)
            .max()
            .map_or(0, |n| n.saturating_add(1));
    }
    if v.code != "OTHER" {
        v.code = country_code(&v.code);
        v.country = country_name(&v.code);
    }
    n.public.name = v.name;
    n.public.country = v.country;
    n.public.city = v.city;
    n.public.code = v.code.clone();
    n.ip = v.ip;
    n.port = v.port;
    n.username = v.username;
    n.visible = v.visible;
    n.country_auto = v.code == "OTHER";
    let mut data = i.data.clone();
    if let Some(index) = index {
        data.nodes[index] = n.clone()
    } else {
        data.nodes.push(n.clone())
    }
    app.save_data(i, data)?;
    crate::telegram::invalidate(app, i);
    app.record(
        i,
        if id.is_empty() {
            "node_created"
        } else {
            "node_updated"
        },
        &n.public.name,
    );
    Ok(ApiReply::ok(
        json!({"node":n,"deployed":false,"message":"服务器配置已保存"}),
    ))
}
pub fn finish_removal(app: &App, i: &mut Inner, id: &str) -> ApiResult<()> {
    let mut data = i.data.clone();
    data.nodes.retain(|n| n.public.id != id);
    data.secrets.remove(id);
    app.save_data(i, data)?;
    if let Some(link) = i.agents.remove(id) {
        link.stop.cancel();
    }
    i.tickets.retain(|_, t| t.node_id != id);
    i.enrollments.retain(|_, e| e.node != id);
    i.ops.transfers.remove(id);
    i.ops.retired.remove(id);
    i.ops.removal_names.remove(id);
    crate::telegram::invalidate(app, i);
    crate::operations::save(app, i)
}
pub fn delete_node(
    app: &App,
    i: &mut Inner,
    c: &Context,
    id: &str,
    body: &[u8],
) -> ApiResult<ApiReply> {
    #[derive(Default, Deserialize)]
    #[serde(default, deny_unknown_fields)]
    struct Removal {
        forget: bool,
    }
    let request: Removal = if body.is_empty() {
        Removal::default()
    } else {
        decode(body)?
    };
    app.guard(i, c, true, true)?;
    crate::auth::require_elevated(i, c)?;
    let Some(n) = i.data.nodes.iter().find(|n| n.public.id == id).cloned() else {
        return Ok(ApiReply::ok(json!({"ok":true})));
    };
    if i.jobs
        .values()
        .any(|j| j.node_id == id && j.state == "running")
    {
        return Err(ApiError::new(409, "请等待部署完成后移除"));
    }
    let transfer = i.ops.transfers.get(id);
    let removing = transfer.filter(|t| t.action == "remove");
    if request.forget && !removing.is_some_and(|t| matches!(t.state.as_str(), "retry" | "failed")) {
        return Err(ApiError::new(409, "仅可在远端清理失败后单独撤销面板记录"));
    }
    if transfer.is_some_and(|t| t.state == "running" && t.action != "remove") {
        return Err(ApiError::new(409, "该服务器仍在执行管理任务"));
    }
    if !i.data.secrets.contains_key(id)
        || !n.public.online
        || !i.agents.contains_key(id)
        || request.forget
        || removing.is_some_and(|t| t.state == "done")
    {
        finish_removal(app, i, id)?;
        app.record(i, "node_removed_offline", &n.public.name);
        return Ok(ApiReply::ok(json!({"ok":true})));
    }
    if let Some(prior) = removing.cloned() {
        if !matches!(prior.state.as_str(), "running" | "pending") {
            let t = i.ops.transfers.get_mut(id).unwrap();
            t.next = 0;
            t.state = "pending".into();
            t.message = "等待重新清理".into();
            if let Err(e) = crate::operations::save(app, i) {
                i.ops.transfers.insert(id.into(), prior);
                return Err(e);
            }
        }
        return Ok(ApiReply::accepted(json!({"ok":true,"pending":true})));
    }
    crate::migration::start_manage(app, i, id, "remove")?;
    let mut data = i.data.clone();
    if let Some(n) = data.nodes.iter_mut().find(|n| n.public.id == id) {
        n.removing = true;
        n.visible = false;
        n.deploy_message = "等待远端清除配置".into();
    }
    app.save_data(i, data)?;
    i.tickets.retain(|_, t| t.node_id != id);
    i.ops.removal_names.insert(id.into(), n.public.name.clone());
    crate::operations::save(app, i)?;
    crate::telegram::invalidate(app, i);
    app.record(i, "node_removal_pending", &n.public.name);
    Ok(ApiReply::accepted(json!({"ok":true,"pending":true})))
}
pub fn renew(app: &App, i: &mut Inner, c: &Context, id: &str, body: &[u8]) -> ApiResult<ApiReply> {
    app.guard(i, c, true, true)?;
    let mut v: RenewalInput = decode(body)?;
    if v.action.is_empty() {
        v.action = "renew".into()
    }
    if !["renew", "stop"].contains(&v.action.as_str()) {
        return Err(ApiError::new(400, "续费操作不正确"));
    }
    let index = i
        .data
        .nodes
        .iter()
        .position(|n| n.public.id == id)
        .ok_or_else(|| ApiError::new(404, "服务器不存在"))?;
    let mut n = i.data.nodes[index].clone();
    if v.version.is_empty() || v.version != n.renewal_version || v.expires_at != n.expires_at {
        return Err(ApiError::new(
            409,
            "此到期周期已处理或发生变化，请刷新后查看",
        ));
    }
    if !renewal_due(&n, now()) {
        return Err(ApiError::new(409, "当前没有待处理的续费提醒"));
    }
    let (action, message) = if v.action == "stop" {
        n.notify_renewal = false;
        ("node_renewal_stopped", "已停止该服务器的续费提醒")
    } else {
        let next = if let Some(s) = &v.next_expires_at {
            let normalized = expiry(s)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| ApiError::new(400, "新到期时间不正确"))?;
            let new_date = normalized
                .parse::<Timestamp>()
                .map_err(|_| ApiError::new(400, "新到期时间不正确"))?;
            let old_date = n
                .expires_at
                .parse::<Timestamp>()
                .map_err(|_| ApiError::new(400, "原到期时间不正确"))?;
            if (new_date, normalized.get(17..19) == Some("60"))
                <= (old_date, n.expires_at.get(17..19) == Some("60"))
            {
                return Err(ApiError::new(400, "新到期时间必须晚于原到期时间"));
            }
            n.renewal_anchor_day = crate::billing::date_anchor(&normalized);
            normalized
        } else {
            if n.renewal_anchor_day == 0 {
                n.renewal_anchor_day = crate::billing::date_anchor(&n.expires_at);
            }
            crate::billing::next_expiry(&n)?
        };
        n.expires_at = next;
        ("node_renewed", "已记录续费并更新到期时间")
    };
    n.renewal_version = token()[..32].into();
    let mut data = i.data.clone();
    data.nodes[index] = n.clone();
    app.save_data(i, data)?;
    crate::telegram::invalidate(app, i);
    app.record(i, action, &n.public.name);
    Ok(ApiReply::ok(
        json!({"node":admin_node(&n),"message":message}),
    ))
}
pub fn site(app: &App, i: &mut Inner, c: &Context, body: &[u8]) -> ApiResult<ApiReply> {
    app.guard(i, c, true, true)?;
    let v: SiteInput = decode(body)?;
    let site = Site {
        name: v.name.trim().into(),
        public: v.public,
    };
    if !valid_text(&site.name, 60) {
        return Err(ApiError::new(400, "请填写有效的站点名称（最多 60 个字符）"));
    }
    let mut data = i.data.clone();
    data.site = site.clone();
    app.save_data(i, data)?;
    app.record(i, "site_updated", &site.name);
    Ok(ApiReply::ok(json!({"site":site})))
}
pub fn commands(app: &App, i: &mut Inner, c: &Context, body: &[u8]) -> ApiResult<ApiReply> {
    app.guard(i, c, true, c.method != "GET")?;
    if c.method == "GET" {
        return Ok(ApiReply::ok(json!({"commands":i.data.commands})));
    }
    if !["POST", "PATCH", "DELETE"].contains(&c.method.as_str()) {
        return Err(ApiError::new(405, "请求方法不正确"));
    }
    let mut id = c
        .path
        .strip_prefix("/api/admin/commands/")
        .unwrap_or("")
        .to_string();
    let index = i.data.commands.iter().position(|v| v.id == id);
    if c.method != "POST" && index.is_none() {
        return Err(ApiError::new(404, "命令不存在"));
    }
    if c.method == "POST" && (!id.is_empty() || i.data.commands.len() >= 50) {
        return Err(ApiError::new(409, "最多保存 50 条常用命令"));
    }
    let mut v = CommandInput::default();
    if c.method != "DELETE" {
        v = decode(body)?;
        v.name = v.name.trim().into();
        v.script = v.script.replace("\r\n", "\n").trim().into();
        if !valid_text(&v.name, 60)
            || v.script.is_empty()
            || v.script.len() > 8192
            || v.script.contains(['\0', '\x1b'])
        {
            return Err(ApiError::new(
                400,
                "请输入命令名称与脚本，脚本最多 8192 字节",
            ));
        }
    }
    let mut data = i.data.clone();
    let (action, name) = match c.method.as_str() {
        "POST" => {
            id = token()[..20].into();
            let name = v.name.clone();
            data.commands.push(SavedCommand {
                id,
                name: v.name,
                script: v.script,
            });
            ("command_created", name)
        }
        "PATCH" => {
            let name = v.name.clone();
            data.commands[index.unwrap()] = SavedCommand {
                id,
                name: v.name,
                script: v.script,
            };
            ("command_updated", name)
        }
        _ => {
            let name = data.commands.remove(index.unwrap()).name;
            ("command_deleted", name)
        }
    };
    app.save_data(i, data)?;
    app.record(i, action, &name);
    Ok(ApiReply::ok(json!({"commands":i.data.commands})))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn expiry_preserves_rfc3339_and_submitted_year_bounds() {
        for (input, utc) in [
            ("2000-01-01T00:00:00+08:00", "1999-12-31T16:00:00Z"),
            (
                "2199-12-31t23:59:59.987654321987-02:00",
                "2200-01-01T01:59:59Z",
            ),
            ("2024-02-29 23:12:34z", "2024-02-29T23:12:34Z"),
            ("2017-01-01T07:59:60+08:00", "2016-12-31T23:59:60Z"),
        ] {
            assert_eq!(expiry(input).as_deref(), Some(utc));
        }
        for input in [
            "1999-12-31T23:59:59-01:00",
            "2025-02-29T00:00:00Z",
            "2026-10-01T00:00Z",
            "2026-10-01T00:00:00+24:00",
            "2026-10-01T00:00:00Z[UTC]",
            "2026-10-01T00:00:00.",
        ] {
            assert_eq!(expiry(input), None);
        }
    }
    #[test]
    fn renewal_calendar_and_urls() {
        let n = Node {
            expires_at: "2026-10-03T23:00:00Z".into(),
            notify_renewal: true,
            ..Default::default()
        };
        assert_eq!(renewal_day(&n.expires_at), "2026-10-04");
        let begin = "2026-10-01T00:00:00+08:00"
            .parse::<Timestamp>()
            .unwrap()
            .as_second();
        assert!(!renewal_due(&n, begin - 1));
        assert!(renewal_due(&n, begin));
        assert!(!safe_provider_url("javascript:alert(1)"));
        assert!(!safe_provider_url("https://user:password@example.com"));
        assert!(safe_provider_url("https://example.com/provider"));
    }
}

#[cfg(test)]
mod contract_tests {
    use super::*;
    #[test]
    fn site_accepts_current_and_legacy_refresh_settings() {
        let current = json!({"name":"Board","public":true});
        let mut legacy = current.clone();
        legacy["refreshSeconds"] = json!(30);
        for site in [current.clone(), legacy] {
            let input: SiteInput = serde_json::from_value(site.clone()).unwrap();
            assert_eq!(input.name, "Board");
            let saved: Site = serde_json::from_value(site).unwrap();
            assert_eq!(serde_json::to_value(saved).unwrap(), current);
        }
    }
    #[test]
    fn existing_browser_lease_payload() {
        let node:NodeInput=decode(br#"{"name":"node","ip":"192.0.2.1","port":22,"username":"root","visible":false,"providerName":"provider","providerURL":"https://example.com","expiresAt":"2026-10-01T00:00:00Z","notifyRenewal":true,"renewalVersion":"previous","country":"region","city":"","code":"IS"}"#).unwrap();
        assert_eq!(node.provider_url.as_deref(), Some("https://example.com"));
        assert_eq!(node.notify_renewal, Some(true));
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct OrderInput {
    ids: Vec<String>,
}
pub fn reorder(app: &App, i: &mut Inner, c: &Context, body: &[u8]) -> ApiResult<ApiReply> {
    app.guard(i, c, true, true)?;
    let value: OrderInput = decode(body)?;
    let expected: std::collections::HashSet<_> =
        i.data.nodes.iter().map(|n| n.public.id.as_str()).collect();
    let received: std::collections::HashSet<_> = value.ids.iter().map(String::as_str).collect();
    if value.ids.len() != expected.len() || received != expected {
        return Err(ApiError::new(409, "服务器列表已变化，请刷新后重新排序"));
    }
    let mut data = i.data.clone();
    for (order, id) in value.ids.iter().enumerate() {
        data.nodes
            .iter_mut()
            .find(|n| &n.public.id == id)
            .unwrap()
            .public
            .order = order as u32;
    }
    app.save_data(i, data)?;
    app.record(i, "nodes_reordered", "更新服务器显示顺序");
    Ok(ApiReply::ok(json!({"ok":true})))
}
