use futures_util::{StreamExt, stream};
use std::{
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    path::Path,
    process::Stdio,
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, BufReader},
    net::TcpStream,
    process::Command,
    time::timeout,
};

const V4: IpAddr = IpAddr::V4(Ipv4Addr::LOCALHOST);
const V6: IpAddr = IpAddr::V6(Ipv6Addr::LOCALHOST);
const PROBE_TIMEOUT: Duration = Duration::from_secs(1);

// Only connect to loopback. A wildcard listener accepts connections on loopback.
fn endpoint(value: &str) -> Option<SocketAddr> {
    let mut address = value.parse::<SocketAddr>().ok()?;
    if address.port() == 0 {
        return None;
    }
    if address.ip().is_unspecified() {
        address.set_ip(if address.is_ipv4() { V4 } else { V6 });
    }
    address.ip().is_loopback().then_some(address)
}

async fn output(program: &Path, args: &[&str]) -> Option<String> {
    let child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .output();
    let data = timeout(Duration::from_millis(600), child)
        .await
        .ok()?
        .ok()?;
    data.status
        .success()
        .then(|| String::from_utf8_lossy(&data.stdout).into_owned())
}

async fn openssh_listeners() -> Vec<SocketAddr> {
    let Some(sshd) = ["/usr/sbin/sshd", "/usr/bin/sshd", "/sbin/sshd"]
        .map(Path::new)
        .into_iter()
        .find(|p| p.is_file())
    else {
        return vec![];
    };
    for flag in ["-G", "-T"] {
        if let Some(config) = output(sshd, &[flag]).await {
            return config
                .lines()
                .filter_map(|line| {
                    let mut words = line.split_whitespace();
                    (words.next()? == "listenaddress").then_some(())?;
                    endpoint(words.next()?)
                })
                .collect();
        }
    }
    vec![]
}

async fn socket_listeners() -> Vec<SocketAddr> {
    let Some(unit) = output(
        Path::new("/usr/bin/systemctl"),
        &[
            "show",
            "ssh.socket",
            "sshd.socket",
            "-p",
            "ActiveState",
            "-p",
            "Listen",
        ],
    )
    .await
    else {
        return vec![];
    };
    active_socket_addresses(&unit)
}

fn active_socket_addresses(unit: &str) -> Vec<SocketAddr> {
    let mut result = Vec::new();
    for block in unit.split("\n\n") {
        if !block.lines().any(|line| line == "ActiveState=active") {
            continue;
        }
        for line in block
            .lines()
            .filter_map(|line| line.strip_prefix("Listen="))
        {
            let words: Vec<_> = line.split_whitespace().collect();
            result.extend(
                words
                    .windows(2)
                    .filter(|pair| pair[1] == "(Stream)")
                    .filter_map(|pair| endpoint(pair[0])),
            );
        }
    }
    result
}

// Preserve the identification, any pre-identification lines, and buffered KEX bytes.
async fn ssh_stream(address: SocketAddr) -> Option<(TcpStream, Vec<u8>)> {
    let stream = TcpStream::connect(address).await.ok()?;
    let mut reader = BufReader::new(stream).take(8192);
    let mut greeting = Vec::new();
    loop {
        let start = greeting.len();
        if reader.read_until(b'\n', &mut greeting).await.ok()? == 0 {
            return None;
        }
        let line = &greeting[start..];
        if line.starts_with(b"SSH-") {
            if !(line.starts_with(b"SSH-2.0-") || line.starts_with(b"SSH-1.99-"))
                || !line.ends_with(b"\n")
                || line.len() > 255
            {
                return None;
            }
            let reader = reader.into_inner();
            greeting.extend_from_slice(reader.buffer());
            return Some((reader.into_inner(), greeting));
        }
    }
}

async fn probe(address: SocketAddr) -> Option<(TcpStream, Vec<u8>)> {
    timeout(PROBE_TIMEOUT, ssh_stream(address))
        .await
        .ok()
        .flatten()
}

pub(super) async fn connect(preferred: u16) -> Option<(TcpStream, Vec<u8>)> {
    let registered = [
        SocketAddr::new(V4, preferred),
        SocketAddr::new(V6, preferred),
    ];
    for address in registered {
        if let Some(stream) = probe(address).await {
            return Some(stream);
        }
    }
    let (sockets, config) = tokio::join!(socket_listeners(), openssh_listeners());
    let mut candidates = Vec::new();
    for address in sockets.into_iter().chain(config) {
        if !registered.contains(&address) && !candidates.contains(&address) {
            candidates.push(address);
        }
    }
    // A silent obsolete listener must not consume the entire tunnel deadline.
    let mut probes = stream::iter(candidates).map(probe).buffer_unordered(3);
    while let Some(result) = probes.next().await {
        if result.is_some() {
            return result;
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::{io::AsyncWriteExt, net::TcpListener};

    #[test]
    fn only_tcp_loopback_from_active_ssh_units() {
        let output = "ActiveState=inactive\nListen=127.0.0.1:9999 (Stream)\n\nListen=[::]:2222 (Stream) 0.0.0.0:2200 (Stream) 127.0.0.2:2022 (Stream) 198.51.100.2:99 (Stream) 127.0.0.1:9 (Datagram) /run/ssh (Stream)\nActiveState=active";
        assert_eq!(
            active_socket_addresses(output),
            vec![
                SocketAddr::new(V6, 2222),
                SocketAddr::new(V4, 2200),
                "127.0.0.2:2022".parse().unwrap()
            ]
        );
        assert!(endpoint("[2001:db8::1]:22").is_none());
        assert!(endpoint("127.0.0.1:0").is_none());
    }

    #[tokio::test]
    async fn fragmented_identification_and_binary_kex_remain_intact() {
        let listener = TcpListener::bind((V4, 0)).await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            socket.write_all(b"Notice\r\nSS").await.unwrap();
            tokio::task::yield_now().await;
            socket.write_all(b"H-2.0-test\r\n\x00\xff").await.unwrap();
        });
        let (socket, mut bytes) = probe(addr).await.unwrap();
        let mut socket = socket;
        socket.read_to_end(&mut bytes).await.unwrap();
        assert_eq!(bytes, b"Notice\r\nSSH-2.0-test\r\n\x00\xff");
        server.await.unwrap();
    }

    #[tokio::test]
    async fn wrong_protocol_is_rejected() {
        let listener = TcpListener::bind((V4, 0)).await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            socket.write_all(b"HTTP/1.1 200 OK\r\n\r\n").await.unwrap();
        });
        assert!(probe(addr).await.is_none());
    }
}
