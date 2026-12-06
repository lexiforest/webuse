//! RESP fixture exercises the real Redis client without requiring a Redis service.
use std::{
    collections::{HashMap, HashSet, VecDeque},
    sync::{Arc, Mutex},
};

use anyhow::Result;
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
};
use webuse::{
    Request,
    state::{RedisQueue, RedisSeen, RequestQueue, RequestSeen},
};

#[derive(Default)]
struct Database {
    lists: HashMap<String, VecDeque<String>>,
    sets: HashMap<String, HashSet<String>>,
}
async fn fixture() -> Result<(String, tokio::task::JoinHandle<()>)> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let address = listener.local_addr()?;
    let database = Arc::new(Mutex::new(Database::default()));
    let task = tokio::spawn(async move {
        loop {
            let Ok((stream, _)) = listener.accept().await else {
                break;
            };
            let database = database.clone();
            tokio::spawn(async move {
                let (read, mut write) = stream.into_split();
                let mut read = BufReader::new(read);
                loop {
                    let mut line = String::new();
                    if read.read_line(&mut line).await.unwrap_or(0) == 0 {
                        break;
                    }
                    let count: usize = line.trim().strip_prefix('*').unwrap().parse().unwrap();
                    let mut args = Vec::new();
                    for _ in 0..count {
                        line.clear();
                        read.read_line(&mut line).await.unwrap();
                        let length: usize = line.trim().strip_prefix('$').unwrap().parse().unwrap();
                        let mut bytes = vec![0; length + 2];
                        read.read_exact(&mut bytes).await.unwrap();
                        args.push(String::from_utf8(bytes[..length].to_vec()).unwrap());
                    }
                    let reply = {
                        let mut db = database.lock().unwrap();
                        let command = args[0].to_uppercase();
                        let key = args.get(1).cloned().unwrap_or_default();
                        let integer = |n: usize| format!(":{n}\r\n");
                        match command.as_str() {
                            "CLIENT" | "SELECT" => "+OK\r\n".into(),
                            "PING" => "+PONG\r\n".into(),
                            "RPUSH" => {
                                let list = db.lists.entry(key).or_default();
                                list.push_back(args[2].clone());
                                integer(list.len())
                            }
                            "LPOP" => match db.lists.entry(key).or_default().pop_front() {
                                Some(value) => format!("{}{}\r\n{value}\r\n", '$', value.len()),
                                None => "$-1\r\n".into(),
                            },
                            "LLEN" => integer(db.lists.get(&key).map(VecDeque::len).unwrap_or(0)),
                            "DEL" => integer(usize::from(db.lists.remove(&key).is_some())),
                            "SADD" => integer(usize::from(
                                db.sets.entry(key).or_default().insert(args[2].clone()),
                            )),
                            "SISMEMBER" => integer(usize::from(
                                db.sets.get(&key).is_some_and(|set| set.contains(&args[2])),
                            )),
                            "SCARD" => integer(db.sets.get(&key).map(HashSet::len).unwrap_or(0)),
                            _ => "-ERR unsupported fixture command\r\n".into(),
                        }
                    };
                    if write.write_all(reply.as_bytes()).await.is_err() {
                        break;
                    }
                }
            });
        }
    });
    Ok((format!("redis://{address}/"), task))
}

#[tokio::test]
async fn redis_queue_roundtrips_and_seen_insertion_is_atomic() -> Result<()> {
    let (url, server) = fixture().await?;
    let queue = RedisQueue::connect(&url, "queue").await?;
    let seen = Arc::new(RedisSeen::connect(&url, "seen").await?);
    let mut request = Request::get("https://test/");
    request.method = "POST".into();
    request.options.json = Some(serde_json::json!({"value":1}));
    request.page_type = Some("detail".into());
    request.depth = 3;
    request.parent_url = Some("https://test/parent".into());
    queue.put(request.clone()).await?;
    assert_eq!(queue.size().await?, 1);
    let restored = queue.pop().await?.unwrap();
    assert_eq!(
        serde_json::to_value(restored)?,
        serde_json::to_value(&request)?
    );
    assert!(queue.pop().await?.is_none());
    queue.put(request).await?;
    queue.clear().await?;
    assert_eq!(queue.size().await?, 0);
    let mut tasks = tokio::task::JoinSet::new();
    for _ in 0..20 {
        let seen = seen.clone();
        tasks.spawn(async move { seen.add("same").await });
    }
    let mut fresh = 0;
    while let Some(result) = tasks.join_next().await {
        if result?? {
            fresh += 1;
        }
    }
    assert_eq!(fresh, 1);
    assert_eq!(seen.size().await?, 1);
    assert!(seen.contains("same").await?);
    assert!(!seen.contains("different").await?);
    let reopened = RedisSeen::connect(&url, "seen").await?;
    assert!(!reopened.add("same").await?);
    server.abort();
    Ok(())
}
