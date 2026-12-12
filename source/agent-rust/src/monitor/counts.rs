use super::read_text;
use crate::wire::SystemCounts;
use std::{fs, path::Path};

pub(super) fn collect() -> SystemCounts {
    SystemCounts {
        tcp: read_text("/proc/net/snmp", 64 * 1024)
            .ok()
            .and_then(|s| tcp_current(&s)),
        udp: udp_sockets(Path::new("/proc/net")),
        processes: process_count(Path::new("/proc")),
    }
}

// The kernel already maintains a combined IPv4/IPv6 gauge. Avoid walking
// potentially very large per-socket tables or collecting any endpoint data.
fn tcp_current(snmp: &str) -> Option<u32> {
    let mut lines = snmp.lines().filter_map(|s| s.strip_prefix("Tcp:"));
    let column = lines
        .next()?
        .split_whitespace()
        .position(|name| name == "CurrEstab")?;
    lines.next()?.split_whitespace().nth(column)?.parse().ok()
}

fn udp_inuse(stats: &str, family: &str) -> Option<u32> {
    let mut fields = stats
        .lines()
        .find_map(|line| line.strip_prefix(family))?
        .split_whitespace();
    while let (Some(key), Some(value)) = (fields.next(), fields.next()) {
        if key == "inuse" {
            return value.parse().ok();
        }
    }
    None
}

fn udp_sockets(net: &Path) -> Option<u32> {
    let v4 = udp_inuse(&read_text(net.join("sockstat"), 16384).ok()?, "UDP:")?;
    let path = net.join("sockstat6");
    // An IPv4-only kernel may not expose sockstat6. A present but unreadable
    // counter is different: never publish an incomplete sum.
    if !path.try_exists().ok()? {
        return Some(v4);
    }
    let v6 = udp_inuse(&read_text(path, 16384).ok()?, "UDP6:")?;
    v4.checked_add(v6)
}

// Iterating the procfs root yields thread group leaders, not every task.
// Do not read command lines or open any per-process files.
fn process_count(root: &Path) -> Option<u32> {
    let mut count = 0u32;
    for entry in fs::read_dir(root).ok()? {
        let name = entry.ok()?.file_name();
        if name.as_encoded_bytes().iter().all(u8::is_ascii_digit) {
            count = count.checked_add(1)?;
        }
    }
    Some(count)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tcp_uses_the_named_gauge_not_the_cumulative_opens() {
        assert_eq!(
            tcp_current(
                "Ip: X\nIp: 2\nTcp: ActiveOpens MaxConn CurrEstab InSegs\nTcp: 999 -1 17 987654\n"
            ),
            Some(17)
        );
        assert_eq!(tcp_current("Tcp: CurrEstab\nTcp: 0"), Some(0));
        for bad in [
            "",
            "Tcp: ActiveOpens\nTcp: 42",
            "Tcp: CurrEstab\nTcp: -1",
            "Tcp: CurrEstab\nUdp: 77",
            "Tcp: CurrEstab\nTcp: 4294967296",
        ] {
            assert_eq!(tcp_current(bad), None);
        }
    }

    #[test]
    fn udp_counts_both_families_and_distinguishes_missing_from_broken() {
        let dir = std::env::temp_dir().join(format!("wren-counts-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        assert_eq!(udp_sockets(&dir), None);
        fs::write(
            dir.join("sockstat"),
            "TCP: inuse 99\nUDPLITE: inuse 9\nUDP: inuse 4 mem 33",
        )
        .unwrap();
        assert_eq!(udp_sockets(&dir), Some(4));
        let v6 = dir.join("sockstat6");
        fs::write(&v6, "UDP6: inuse 6").unwrap();
        assert_eq!(udp_sockets(&dir), Some(10));
        for bad in ["UDP6: mem 10", "UDP6: inuse 4294967295", "UDP6: inuse -1"] {
            fs::write(&v6, bad).unwrap();
            assert_eq!(udp_sockets(&dir), None);
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn only_visible_pid_directories_are_counted() {
        let dir = std::env::temp_dir().join(format!("wren-pids-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        for id in ["1", "1234", "self", "thread-self", "4abc", "net"] {
            fs::create_dir(dir.join(id)).unwrap();
        }
        fs::create_dir_all(dir.join("1/task/2")).unwrap();
        assert_eq!(process_count(&dir), Some(2));
        fs::remove_dir_all(&dir).unwrap();
        assert_eq!(process_count(&dir), None);
    }
}
