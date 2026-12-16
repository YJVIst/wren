use crate::wire::{MAX_PROCESSES, ProcessReport, ProcessUsage, ProcessWatch};
use std::{
    collections::HashMap,
    fs,
    time::{Duration, Instant},
};

#[derive(Default)]
pub(super) struct Sampler {
    previous: HashMap<u32, (u64, u64)>,
    at: Option<Instant>,
}

// /proc/<pid>/stat field 2 is parenthesized and may contain spaces or ')'.
fn parse(raw: &[u8]) -> Option<(&[u8], u64, u64, u64)> {
    let open = raw.iter().position(|&b| b == b'(')?;
    let close = raw.iter().rposition(|&b| b == b')')?;
    let name = raw.get(open + 1..close)?;
    let mut fields = std::str::from_utf8(&raw[close + 1..])
        .ok()?
        .split_whitespace();
    if matches!(fields.next()?, "Z" | "X") {
        return None;
    }
    let utime = fields.nth(10)?.parse::<u64>().ok()?;
    let stime = fields.next()?.parse().ok()?;
    let start = fields.nth(6)?.parse().ok()?;
    let rss = fields.nth(1)?.parse().ok()?;
    Some((name, start, utime.checked_add(stime)?, rss))
}

fn cpu(previous: Option<&(u64, u64)>, start: u64, ticks: u64, budget: f64) -> Option<f64> {
    let &(birth, last) = previous?;
    if birth != start || budget <= 0.0 {
        return None;
    }
    let value = 100.0 * ticks.checked_sub(last)? as f64 / budget;
    Some(value.min(crate::wire::MAX_CPUS as f64 * 100.0))
}
fn score(p: &ProcessUsage, r: ProcessWatch) -> f64 {
    let a = if r.cpu > 0 {
        p.cpu.unwrap_or_default() / r.cpu as f64
    } else {
        0.0
    };
    let b = if r.memory > 0 {
        p.memory / r.memory as f64
    } else {
        0.0
    };
    a.max(b)
}

impl Sampler {
    pub(super) fn sample(
        &mut self,
        rule: Option<ProcessWatch>,
        total: u64,
    ) -> Option<ProcessReport> {
        let Some(rule) = rule.filter(|r| r.cpu != 0 || r.memory != 0) else {
            *self = Self::default();
            return None;
        };
        let now = Instant::now();
        let hz = rustix::param::clock_ticks_per_second();
        let page = rustix::param::page_size() as u64;
        let elapsed = self.at.map(|t| now.duration_since(t)).unwrap_or_default();
        if elapsed > Duration::from_secs(8) {
            self.previous.clear()
        }
        let budget = elapsed.as_secs_f64() * hz as f64;
        let mut next = HashMap::new();
        let mut items = Vec::new();
        let mut limited = false;
        // A busy or restricted /proc must not stall host reporting or the SSH transport.
        let mut scanned = 0;
        for entry in fs::read_dir("/proc").ok()?.flatten() {
            let Some(pid) = entry
                .file_name()
                .to_str()
                .and_then(|s| s.parse::<u32>().ok())
            else {
                continue;
            };
            scanned += 1;
            if scanned > 16384 || (scanned % 64 == 0 && now.elapsed() > Duration::from_millis(250))
            {
                limited = true;
                break;
            }
            let Ok(raw) = fs::read(entry.path().join("stat")) else {
                continue;
            };
            let Some((comm, start, ticks, rss)) = parse(&raw) else {
                continue;
            };
            next.insert(pid, (start, ticks));
            let cpu = cpu(self.previous.get(&pid), start, ticks, budget);
            let memory = (rss.saturating_mul(page) as f64 * 100.0 / total.max(1) as f64).min(100.0);
            if memory == 0.0 && cpu.unwrap_or_default() == 0.0 {
                continue;
            }
            let mut name: String = String::from_utf8_lossy(comm)
                .chars()
                .take(32)
                .map(|c| {
                    if c.is_alphanumeric() || " ._+-".contains(c) {
                        c
                    } else {
                        '_'
                    }
                })
                .collect();
            if name.trim().is_empty() {
                name = "unknown".into()
            }
            items.push(ProcessUsage {
                pid,
                start,
                name,
                cpu,
                memory,
            });
        }
        if next.is_empty() {
            return None;
        }
        self.previous = next;
        self.at = Some(now);
        // Rank by the configured limits, so all over-limit processes precede normal ones.
        items.sort_unstable_by(|a, b| {
            score(b, rule)
                .total_cmp(&score(a, rule))
                .then(a.pid.cmp(&b.pid))
        });
        let high = items.iter().take_while(|p| score(p, rule) >= 1.0).count();
        limited |= high > MAX_PROCESSES;
        items.truncate(high.clamp(3, MAX_PROCESSES));
        Some(ProcessReport { items, limited })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stat_and_identity() {
        let data = b"7 (a b) x) S 1 2 3 4 5 6 7 8 9 10 125 75 0 0 0 0 0 0 876 1234 2048 0";
        assert_eq!(parse(data), Some((&b"a b) x"[..], 876, 200, 2048)));
        assert_eq!(parse(b"1 (bad) R 1"), None);
        assert_eq!(cpu(Some(&(123, 20)), 123, 320, 300.0), Some(100.0));
        assert_eq!(cpu(Some(&(123, 20)), 124, 320, 300.0), None);
        assert_eq!(cpu(Some(&(123, 20)), 123, 10, 300.0), None);
    }
    #[test]
    fn only_collect_when_requested() {
        let mut s = Sampler::default();
        assert!(s.sample(None, 1).is_none());
        let r = s
            .sample(
                Some(ProcessWatch {
                    cpu: 90,
                    memory: 30,
                }),
                1 << 30,
            )
            .unwrap();
        assert!(r.items.len() <= MAX_PROCESSES);
        assert!(r.items.iter().all(|p| p.cpu.is_none()));
        assert!(s.sample(None, 1).is_none() && s.previous.is_empty());
    }
}
