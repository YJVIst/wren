//! Controller-observed reporting time over its observed lifetime, independent of board visits.
use crate::core::{App, atomic_json, now, read_json};
use crate::model::Node;
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, VecDeque},
    path::Path,
    time::Duration,
};

pub const REPORT_TIMEOUT: i64 = 15;
const CHECKPOINT: i64 = 30;
const FILE: &str = "report-availability.json";

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Span {
    start: i64,
    end: i64,
    online: bool,
    // A real online-to-offline transition, not the first observation after a gap.
    disconnected: bool,
}

#[derive(Clone, Default, Serialize, Deserialize)]
pub struct History {
    // Older checkpoints contain only spans. Fold them into totals on load.
    #[serde(default)]
    totals: Summary,
    spans: VecDeque<Span>,
    #[serde(skip)]
    cursor: Option<i64>,
    #[serde(skip)]
    deadline: Option<i64>,
    #[serde(skip)]
    disconnect_at: Option<i64>,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub observed_seconds: i64,
    pub offline_seconds: i64,
    pub disconnects: usize,
    pub last_disconnect: Option<i64>,
}

impl Summary {
    fn include(&mut self, span: &Span) {
        let seconds = span.end - span.start;
        if seconds <= 0 {
            return;
        }
        self.observed_seconds += seconds;
        if !span.online {
            self.offline_seconds += seconds;
            if span.disconnected {
                self.disconnects += 1;
                self.last_disconnect = Some(span.start);
            }
        }
    }
}

impl History {
    fn compact(&mut self) {
        while self.spans.len() > 1 {
            if let Some(span) = self.spans.pop_front() {
                self.totals.include(&span);
            }
        }
    }

    fn recorded_through(&self, at: i64) -> i64 {
        self.spans.back().map_or(at, |span| at.max(span.end))
    }

    fn resume(&mut self, at: i64) {
        self.compact();
        self.cursor = Some(self.recorded_through(at + REPORT_TIMEOUT));
        self.deadline = None;
        self.disconnect_at = None;
    }

    fn append(&mut self, start: i64, end: i64, online: bool) {
        if end <= start {
            return;
        }
        if let Some(last) = self.spans.back_mut()
            && last.end == start
            && last.online == online
        {
            last.end = end;
            return;
        }
        self.spans.push_back(Span {
            start,
            end,
            online,
            disconnected: !online && self.disconnect_at == Some(start),
        });
        self.compact();
    }

    fn advance(&mut self, at: i64) {
        let Some(start) = self.cursor else { return };
        if at <= start {
            return;
        }
        if at - start > CHECKPOINT {
            self.resume(at);
            return;
        }
        let until = self.deadline.unwrap_or(start).clamp(start, at);
        self.append(start, until, true);
        if self.deadline.is_some_and(|d| d <= at) {
            self.disconnect_at = self.deadline.take();
        }
        self.append(until, at, false);
        self.cursor = Some(at);
    }

    pub fn report(&mut self, at: i64) {
        self.advance(at);
        // A first report also ends the startup grace period for this node.
        self.cursor = Some(self.recorded_through(at));
        self.deadline = Some(at + REPORT_TIMEOUT);
        self.disconnect_at = None;
    }

    pub fn disconnect(&mut self, at: i64) {
        self.advance(at);
        if self.deadline.take().is_some() {
            self.disconnect_at = Some(at);
        }
    }

    fn summary(&self) -> Option<Summary> {
        let mut result = self.totals.clone();
        for span in &self.spans {
            result.include(span);
        }
        (result.observed_seconds > 0).then_some(result)
    }
}

pub fn load(dir: &Path, nodes: &mut [Node]) {
    let mut saved = match read_json::<HashMap<String, History>>(&dir.join(FILE)) {
        Ok(data) => data,
        Err(e) => {
            if e.kind() != std::io::ErrorKind::NotFound {
                eprintln!("Report availability history unavailable: {e}");
            }
            HashMap::new()
        }
    };
    let at = now();
    for node in nodes {
        node.public.report_availability = None;
        if !node.demo
            && let Some(mut history) = saved.remove(&node.public.id)
        {
            history.resume(at);
            node.public.report_availability = history.summary();
            node.report_history = history;
        }
    }
}

pub async fn observe(app: App) {
    let mut clock = tokio::time::interval(Duration::from_secs(2));
    clock.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut saved_at = now();
    loop {
        let stopping =
            tokio::select! { _ = app.0.stop.cancelled() => true, _ = clock.tick() => false };
        let at = now();
        let checkpoint = stopping || at.abs_diff(saved_at) >= CHECKPOINT as u64;
        let snapshot = {
            let mut i = app.lock();
            for n in &mut i.data.nodes {
                if n.demo {
                    continue;
                }
                n.report_history.advance(at);
                n.public.report_availability = n.report_history.summary();
            }
            checkpoint.then(|| {
                i.data
                    .nodes
                    .iter()
                    .filter(|n| !n.demo && n.report_history.cursor.is_some())
                    .map(|n| (n.public.id.clone(), n.report_history.clone()))
                    .collect::<HashMap<_, _>>()
            })
        };
        if let Some(snapshot) = snapshot {
            let path = app.0.dir.join(FILE);
            match tokio::task::spawn_blocking(move || atomic_json(&path, &snapshot)).await {
                Ok(Ok(())) => saved_at = at,
                _ => eprintln!("Could not checkpoint report availability"),
            }
        }
        if stopping {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_report_silence_and_reconnect() {
        let mut h = History::default();
        h.advance(50);
        assert!(h.summary().is_none());
        h.report(100);
        assert!(h.summary().is_none());
        h.report(106);
        h.advance(123);
        h.report(128);
        h.advance(135);
        let s = h.summary().unwrap();
        assert_eq!(
            (
                s.observed_seconds,
                s.offline_seconds,
                s.disconnects,
                s.last_disconnect
            ),
            (35, 7, 1, Some(121))
        );
    }

    #[test]
    fn a_socket_close_and_timeout_count_only_once() {
        let mut h = History::default();
        h.report(10);
        h.disconnect(13);
        h.disconnect(15);
        h.advance(24);
        h.report(26);
        h.advance(28);
        let s = h.summary().unwrap();
        assert_eq!(
            (
                s.observed_seconds,
                s.offline_seconds,
                s.disconnects,
                s.last_disconnect
            ),
            (18, 13, 1, Some(13))
        );
    }

    #[test]
    fn restart_preserves_history_and_excludes_controller_gap() {
        let mut h = History::default();
        h.report(100);
        h.advance(110);
        let saved = serde_json::to_vec(&h).unwrap();
        let mut h: History = serde_json::from_slice(&saved).unwrap();
        h.resume(210);
        h.advance(212);
        h.report(213);
        h.advance(223);
        let s = h.summary().unwrap();
        assert_eq!(
            (s.observed_seconds, s.offline_seconds, s.disconnects),
            (20, 0, 0)
        );
        h.resume(300);
        h.advance(321);
        let s = h.summary().unwrap();
        assert_eq!(
            (s.observed_seconds, s.offline_seconds, s.disconnects),
            (26, 6, 0)
        );
    }

    #[test]
    fn old_checkpoints_migrate_once_without_counting_unobserved_gaps() {
        let old = r#"{"spans":[{"start":1,"end":100,"online":true,"disconnected":false},{"start":100,"end":105,"online":false,"disconnected":true},{"start":200,"end":210,"online":true,"disconnected":false}]}"#;
        let mut h: History = serde_json::from_str(old).unwrap();
        for at in [215, 500_000] {
            h.resume(at);
            let s = h.summary().unwrap();
            assert_eq!(
                (
                    s.observed_seconds,
                    s.offline_seconds,
                    s.disconnects,
                    s.last_disconnect
                ),
                (114, 5, 1, Some(100))
            );
            assert_eq!(h.spans.len(), 1);
            h = serde_json::from_slice(&serde_json::to_vec(&h).unwrap()).unwrap();
        }
    }

    #[test]
    fn backward_clock_step_does_not_double_count() {
        let mut h = History::default();
        h.report(100);
        h.report(110);
        h.report(105);
        h.advance(115);
        let s = h.summary().unwrap();
        assert_eq!((s.observed_seconds, s.offline_seconds), (15, 0));
    }

    #[test]
    fn outage_and_online_time_survive_past_a_day() {
        const DAY: i64 = 86400;
        let mut h = History::default();
        h.report(100);
        h.disconnect(105);
        for at in (110..=DAY + 120).step_by(5) {
            h.advance(at);
        }
        let s = h.summary().unwrap();
        assert_eq!(
            (
                s.observed_seconds,
                s.offline_seconds,
                s.disconnects,
                s.last_disconnect
            ),
            (DAY + 20, DAY + 15, 1, Some(105))
        );
        assert_eq!(h.spans.len(), 1);
    }
}
