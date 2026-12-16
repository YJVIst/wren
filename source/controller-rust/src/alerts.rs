//! Alerts are advanced by accepted samples, never by board reads or notification ticks.
use crate::core::*;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use vistart_probe_agent::wire::{MAX_CPUS, MAX_PROCESSES, Metrics, ProcessReport, ProcessWatch};

const RECOVERY: i64 = 15;
const MAX_GAP: i64 = 8;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Rules {
    enabled: bool,
    duration: u32,
    cpu: u8,
    memory: u8,
    swap: u8,
    disk: u8,
    process_cpu: u32,
    process_memory: u8,
}
impl Default for Rules {
    fn default() -> Self {
        Self {
            enabled: true,
            duration: 120,
            cpu: 90,
            memory: 90,
            swap: 85,
            disk: 90,
            process_cpu: 90,
            process_memory: 30,
        }
    }
}
impl Rules {
    pub fn valid(&self) -> bool {
        (15..=3600).contains(&self.duration)
            && [
                self.cpu,
                self.memory,
                self.disk,
                self.swap,
                self.process_memory,
            ]
            .iter()
            .all(|v| *v <= 100)
            && self.process_cpu <= 10000
    }
    pub fn watch(self) -> Option<ProcessWatch> {
        (self.enabled && (self.process_cpu > 0 || self.process_memory > 0)).then_some(
            ProcessWatch {
                cpu: self.process_cpu,
                memory: self.process_memory,
            },
        )
    }
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Cpu,
    Memory,
    Swap,
    Disk,
    ProcessCpu,
    ProcessMemory,
}
impl Kind {
    fn label(self) -> &'static str {
        match self {
            Self::Cpu => "CPU",
            Self::Memory => "内存",
            Self::Swap => "Swap",
            Self::Disk => "磁盘",
            Self::ProcessCpu => "进程 CPU",
            Self::ProcessMemory => "进程内存",
        }
    }
}
#[derive(PartialEq, Eq, PartialOrd, Ord, Clone, Debug)]
struct Key {
    kind: Kind,
    name: String,
    pid: u32,
    start: u64,
}
impl Key {
    fn host(kind: Kind) -> Self {
        Self {
            kind,
            name: String::new(),
            pid: 0,
            start: 0,
        }
    }
}
#[derive(Clone)]
struct Timer {
    since: i64,
    value: f64,
    limit: u32,
    low: Option<i64>,
    active: bool,
}
#[derive(Clone, Default)]
pub struct Monitor {
    previous: i64,
    boot: String,
    timers: BTreeMap<Key, Timer>,
    report: Option<ProcessReport>,
    notified: BTreeSet<Key>,
}
pub fn valid_report(report: &ProcessReport) -> bool {
    let mut pids = BTreeSet::new();
    report.items.len() <= MAX_PROCESSES
        && report.items.iter().all(|p| {
            p.pid > 0
                && pids.insert(p.pid)
                && valid_text(&p.name, 32)
                && p.name
                    .chars()
                    .all(|c| c.is_alphanumeric() || " ._+-".contains(c))
                && (0.0..=100.0).contains(&p.memory)
                && p.cpu
                    .is_none_or(|v| (0.0..=100.0 * MAX_CPUS as f64).contains(&v))
        })
}

impl Monitor {
    pub fn update(&mut self, rules: Rules, m: &Metrics, at: i64) {
        if !rules.enabled {
            *self = Self::default();
            return;
        }
        let mut readings = Vec::with_capacity(8);
        let ratio = |n: u64, d: u64| n as f64 * 100.0 / d as f64;
        readings.push((Key::host(Kind::Cpu), m.cpu, rules.cpu as u32));
        readings.push((
            Key::host(Kind::Memory),
            ratio(m.memory_used, m.memory_total),
            rules.memory as u32,
        ));
        if m.swap_total > 0 {
            readings.push((
                Key::host(Kind::Swap),
                ratio(m.swap_used, m.swap_total),
                rules.swap as u32,
            ))
        }
        for v in &m.volumes {
            readings.push((
                Key {
                    name: v.name.clone(),
                    ..Key::host(Kind::Disk)
                },
                ratio(v.used, v.total),
                rules.disk as u32,
            ))
        }
        let report = m.processes.as_ref().filter(|_| rules.watch().is_some());
        if let Some(report) = report {
            for p in &report.items {
                let key = |kind| Key {
                    kind,
                    pid: p.pid,
                    name: p.name.clone(),
                    start: p.start,
                };
                if let Some(cpu) = p.cpu {
                    readings.push((key(Kind::ProcessCpu), cpu, rules.process_cpu))
                }
                readings.push((
                    key(Kind::ProcessMemory),
                    p.memory,
                    rules.process_memory as u32,
                ))
            }
        }
        // An incomplete scan cannot confirm that an omitted process recovered.
        // Discard unknown streaks without creating a recovery notification.
        if report.is_none_or(|r| r.limited) {
            let observed: BTreeSet<_> = readings
                .iter()
                .filter(|r| r.0.pid != 0)
                .map(|r| &r.0)
                .collect();
            let known = |k: &Key| k.pid == 0 || observed.contains(k);
            self.timers.retain(|k, _| known(k));
            self.notified.retain(known);
        }
        self.advance(at, &m.boot_id, rules.duration, readings);
        self.report = report.cloned()
    }
    fn advance(&mut self, at: i64, boot: &str, duration: u32, readings: Vec<(Key, f64, u32)>) {
        if at < self.previous || at - self.previous > MAX_GAP || self.boot != boot {
            *self = Self::default();
            self.boot = boot.into();
        }
        self.previous = at;
        // Absence from the bounded list is a break in continuous high usage.
        // Keep active incidents through a short low interval, never pending ones.
        for t in self.timers.values_mut() {
            t.low.get_or_insert(at);
        }
        for (key, value, limit) in readings {
            if limit == 0 || value < limit as f64 {
                continue;
            }
            let t = self.timers.entry(key).or_insert(Timer {
                since: at,
                value,
                limit,
                low: None,
                active: false,
            });
            t.value = value;
            t.low = None;
            t.active = at - t.since >= duration as i64;
        }
        self.timers
            .retain(|_, t| t.low.is_none_or(|low| t.active && at - low < RECOVERY));
        if self.timers.values().any(|t| t.active) {
            // A recurring incident must alert again even if another one never cleared.
            self.notified
                .retain(|k| self.timers.get(k).is_some_and(|t| t.active));
        }
    }
    fn active(&self) -> impl Iterator<Item = (&Key, &Timer)> {
        self.timers.iter().filter(|(_, t)| t.active)
    }
    pub fn categories(&self) -> Vec<Kind> {
        let mut v: Vec<_> = self.active().map(|(k, _)| k.kind).collect();
        v.dedup();
        v
    }
    pub fn admin(&self, v: &mut Value) {
        let details:Vec<_>=self.active().map(|(k,t)|json!({"kind":k.kind,"name":k.name,"pid":k.pid,"since":t.since,"value":t.value,"limit":t.limit,"recovering":t.low.is_some()})).collect();
        if !details.is_empty() {
            v["resourceDetails"] = json!(details)
        }
        if let Some(report) = &self.report {
            let rows: Vec<_> = report
                .items
                .iter()
                .take(3)
                .map(|p| json!({"pid":p.pid,"name":p.name,"cpu":p.cpu,"memory":p.memory}))
                .collect();
            v["processMonitor"] = json!({"limited":report.limited,"items":rows});
        }
    }
    pub fn transition(&self) -> Option<bool> {
        let mut count = 0;
        for (k, _) in self.active() {
            if !self.notified.contains(k) {
                return Some(false);
            }
            count += 1;
        }
        (count == 0 && !self.notified.is_empty()).then_some(true)
    }
    pub fn acknowledge(&mut self) {
        self.notified = self.active().map(|(k, _)| k.clone()).collect()
    }
    pub fn summary(&self, private: bool) -> String {
        let mut lines = Vec::new();
        for (k, t) in self.active().take(6) {
            let subject = if !private || k.name.is_empty() {
                String::new()
            } else if k.pid > 0 {
                format!(" {} (PID {})", k.name, k.pid)
            } else {
                format!(" {}", k.name)
            };
            lines.push(format!(
                "{}{}  {:.1}% · 阈值 {}%",
                k.kind.label(),
                subject,
                t.value,
                t.limit
            ));
        }
        let count = self.active().count();
        if count > 6 {
            lines.push(format!("另有 {} 项异常", count - 6))
        }
        lines.join("\n")
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Input {
    node_id: String,
    #[serde(deserialize_with = "Deserialize::deserialize")]
    rules: Option<Rules>,
}
fn view(i: &Inner) -> Value {
    let overrides: BTreeMap<_, _> = i
        .data
        .nodes
        .iter()
        .filter_map(|n| n.alert_rules.map(|r| (&n.public.id, r)))
        .collect();
    json!({"defaults":i.data.alert_rules,"overrides":overrides,"recommended":Rules::default(),"recovery":RECOVERY})
}
pub fn api(app: &App, i: &mut Inner, c: &Context, body: &[u8]) -> ApiResult<ApiReply> {
    app.guard(i, c, true, c.method != "GET")?;
    if c.method == "GET" {
        return Ok(ApiReply::ok(view(i)));
    }
    if c.method != "PUT" {
        return Err(ApiError::new(405, "请求方式不支持"));
    }
    let v: Input = decode(body)?;
    if v.rules.is_some_and(|r| !r.valid()) {
        return Err(ApiError::new(400, "资源阈值或持续时间超出范围"));
    }
    let mut data = i.data.clone();
    let subject = if v.node_id.is_empty() {
        let rules = v.rules.ok_or_else(|| ApiError::new(400, "需要默认规则"))?;
        if data.alert_rules != rules {
            data.alert_rules = rules;
            for n in &mut data.nodes {
                if n.alert_rules.is_none() {
                    n.monitor = Monitor::default()
                }
            }
        }
        "默认规则"
    } else {
        let n = data
            .nodes
            .iter_mut()
            .find(|n| n.public.id == v.node_id && !n.removing && !n.demo)
            .ok_or_else(|| ApiError::new(404, "服务器不存在"))?;
        if n.alert_rules != v.rules {
            n.alert_rules = v.rules;
            n.monitor = Monitor::default()
        }
        &v.node_id
    };
    app.save_data(i, data)?;
    crate::telegram::invalidate(app, i);
    app.record(i, "resource_alerts_changed", subject);
    Ok(ApiReply::ok(view(i)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use vistart_probe_agent::wire::ProcessUsage;
    fn row(pid: u32, start: u64) -> Key {
        Key {
            kind: Kind::ProcessCpu,
            pid,
            start,
            name: "worker".into(),
        }
    }
    #[test]
    fn continuous_only_and_restart() {
        let mut watcher = Monitor::default();
        for t in (0..=12).step_by(3) {
            watcher.advance(t, "boot", 15, vec![(Key::host(Kind::Cpu), 91., 90)]);
        }
        watcher.advance(15, "boot", 15, vec![(Key::host(Kind::Cpu), 89.9, 90)]);
        for t in (18..=30).step_by(3) {
            watcher.advance(t, "boot", 15, vec![(Key::host(Kind::Cpu), 90., 90)]);
            assert!(watcher.categories().is_empty())
        }
        watcher.advance(33, "boot", 15, vec![(Key::host(Kind::Cpu), 90., 90)]);
        assert_eq!(watcher.categories(), vec![Kind::Cpu]);
        watcher.acknowledge();
        for t in (36..=48).step_by(3) {
            watcher.advance(t, "boot", 15, vec![]);
            assert_eq!(watcher.transition(), None);
        }
        watcher.advance(51, "boot", 15, vec![]);
        assert_eq!(watcher.transition(), Some(true));
        watcher.acknowledge();
        watcher.advance(54, "boot", 15, vec![]);
        assert_eq!(watcher.transition(), None);
        for t in [57, 60, 63, 66, 90, 93, 96, 99] {
            watcher.advance(t, "boot", 15, vec![(row(7, 11), 95., 90)]);
            assert!(watcher.categories().is_empty())
        }
        for t in [102, 105, 108, 111, 114] {
            watcher.advance(t, "boot", 15, vec![(row(7, 22), 95., 90)]);
            assert!(watcher.categories().is_empty())
        }
        watcher.advance(117, "boot", 15, vec![(row(7, 22), 95., 90)]);
        assert_eq!(watcher.transition(), Some(false));
        watcher.advance(120, "next", 15, vec![(row(7, 22), 95., 90)]);
        assert_eq!(watcher.transition(), None);
        assert!(watcher.categories().is_empty())
    }
    #[test]
    fn recurring_process_while_host_stays_high() {
        let mut monitor = Monitor::default();
        for t in (0..=51).step_by(3) {
            let mut readings = vec![(Key::host(Kind::Cpu), 91., 90)];
            if !(18..36).contains(&t) {
                readings.push((row(5, 10), 122., 90));
            }
            monitor.advance(t, "boot", 15, readings);
            if t == 15 || t == 51 {
                assert_eq!(monitor.transition(), Some(false));
                monitor.acknowledge();
            } else {
                assert_eq!(monitor.transition(), None);
            }
        }
    }
    #[test]
    fn legacy_bounds_and_disabled() {
        let data: crate::model::Data = serde_json::from_str("{}").unwrap();
        assert_eq!(data.alert_rules, Rules::default());
        let disabled = Rules {
            process_cpu: 0,
            process_memory: 0,
            ..Default::default()
        };
        assert!(disabled.watch().is_none());
        assert!(
            !Rules {
                memory: 101,
                ..disabled
            }
            .valid()
        );
        assert!(
            !Rules {
                duration: 0,
                ..disabled
            }
            .valid()
        );
        assert!(serde_json::from_str::<Input>(r#"{"nodeId":"n"}"#).is_err());
        let proc = ProcessUsage {
            pid: 1,
            start: 2,
            name: "worker".into(),
            cpu: Some(220.3),
            memory: 10.0,
        };
        let mut p = ProcessReport {
            items: vec![proc.clone()],
            limited: false,
        };
        assert!(valid_report(&p));
        p.items.push(proc);
        assert!(!valid_report(&p));
        p.items.pop();
        p.items[0].name = "<x>".into();
        assert!(!valid_report(&p));
        p.items[0].name = "worker".into();
        p.items[0].memory = 100.1;
        assert!(!valid_report(&p));
    }
}
