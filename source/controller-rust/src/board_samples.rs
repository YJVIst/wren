// V2 adds an append operation to the sampleSequence patch. Other fields and the
// snapshot use the legacy representation, including absence of disk history.
use serde_json::{Value, json};

const MAX_SAFE_SEQUENCE: u64 = (1 << 53) - 1;
use crate::model::TIMED_HISTORY_CAPACITY as CAPACITY;

fn retained(before: &[Value], after: &[Value], added: usize) -> bool {
    let keep = before.len().min(CAPACITY - added);
    after.len() == keep + added && after[..keep] == before[before.len() - keep..]
}

fn disk(row: &Value) -> Option<&[Value]> {
    match row.get("diskRateHistory") {
        None => Some(&[]),
        Some(value) => Some(value.as_array()?.as_slice()),
    }
}

fn append(old: &Value, new: &Value, path: &[Value]) -> Option<Value> {
    let base = old["sampleSequence"].as_u64()?;
    let end = new["sampleSequence"].as_u64()?;
    let count = usize::try_from(end.checked_sub(base)?).ok()?;
    if !(1..=CAPACITY).contains(&count) || end > MAX_SAFE_SEQUENCE {
        return None;
    }
    let old_time = old["sampleTimeline"].as_array()?;
    let time = new["sampleTimeline"].as_array()?;
    let cpu = new["history"].as_array()?;
    if !retained(old_time, time, count) || !retained(old["history"].as_array()?, cpu, count) {
        return None;
    }
    let rates = disk(new)?;
    if !(retained(disk(old)?, rates, count) || count == 1 && rates.is_empty()) {
        return None;
    }
    let mut previous = old_time.last()?["at"].as_i64()?;
    let mut points = Vec::with_capacity(count);
    for index in 0..count {
        let stamp = &time[time.len() - count + index];
        let at = stamp["at"].as_i64()?;
        if at <= previous {
            return None;
        }
        previous = at;
        // The old browser expects a busy percentage or null at index 2. Leave
        // it empty and extend the tuple so cached clients can still read CPU.
        let mut point = vec![
            json!(at),
            cpu[cpu.len() - count + index].clone(),
            Value::Null,
        ];
        if !rates.is_empty() {
            point.push(Value::Bool(stamp["gap"] == true));
            point.push(rates[rates.len() - count + index].clone());
        } else if stamp["gap"] == true {
            point.push(Value::Bool(true));
        }
        points.push(point);
    }
    Some(json!([path, end, base, points]))
}

pub(super) fn compact(ops: &mut Vec<Value>, old: &Value, new: &Value, admin: bool) {
    fn field(op: &Value, admin: bool) -> Option<&str> {
        let parts = op[0].as_array()?;
        match (admin, parts.as_slice()) {
            (false, [key]) => key.as_str(),
            (true, [prefix, key]) if prefix == "public" => key.as_str(),
            _ => None,
        }
    }
    let Some(sequence) = ops
        .iter()
        .find(|op| field(op, admin) == Some("sampleSequence"))
    else {
        return;
    };
    let (old, new) = if admin {
        (&old["public"], &new["public"])
    } else {
        (old, new)
    };
    let Some(operation) = append(old, new, sequence[0].as_array().unwrap()) else {
        return;
    };
    let replaced = |op: &Value| {
        matches!(
            field(op, admin),
            Some("sampleSequence" | "sampleTimeline" | "history" | "diskRateHistory")
        )
    };
    // A large batch may be cheaper to send in the standard column arrays.
    let size: usize = ops
        .iter()
        .filter(|op| replaced(op))
        .map(|op| op.to_string().len() + 1)
        .sum();
    if operation.to_string().len() + 1 >= size {
        return;
    }
    ops.retain(|op| !replaced(op));
    ops.push(operation);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rollover_batches_verification_and_clock_resets() {
        let make = |start: u64| {
            let stamps = (start..start + 48)
                .map(|i| json!({"at":i*3000}))
                .collect::<Vec<_>>();
            json!({"sampleSequence":start+47,"history":vec![2;48],"sampleTimeline":stamps,"diskRateHistory":vec![[0,1024];48]})
        };
        let old = make(1);
        let mut new = make(3);
        let path = [json!("sampleSequence")];
        let op = append(&old, &new, &path).unwrap();
        assert_eq!(
            op,
            json!([
                path,
                50,
                48,
                [
                    [147000, 2, null, false, [0, 1024]],
                    [150000, 2, null, false, [0, 1024]]
                ]
            ])
        );
        new["history"][1] = json!(3);
        assert!(append(&old, &new, &path).is_none());
        let mut reset = make(2);
        reset["sampleTimeline"] = json!([{"at":100}]);
        assert!(append(&old, &reset, &path).is_none());
        let mut missing = make(2);
        missing.as_object_mut().unwrap().remove("diskRateHistory");
        missing["sampleTimeline"][47]["gap"] = json!(true);
        assert_eq!(
            append(&old, &missing, &path).unwrap()[3],
            json!([[147000, 2, null, true]])
        );
    }
}
