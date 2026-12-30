// Prices in integer ticks. One session per row, oldest first.
use std::fmt::Write;

pub fn replay<T: PartialOrd>(bars: &[[T; 5]]) -> Vec<i8> {
    let mut fills = vec![0; bars.len()];
    let mut holding = false;
    for i in 20..bars.len() {
        let close = &bars[i][3];
        let signal = if holding {
            bars[i - 10..i].iter().all(|b| close < &b[2])
        } else {
            bars[i - 20..i].iter().all(|b| close > &b[1])
        };
        if signal {
            // +/-2 denotes a signal awaiting the next open.
            let side = if holding { -1 } else { 1 };
            if i + 1 == bars.len() && fills[i] == 0 {
                fills[i] = side * 2;
            } else if i + 1 < bars.len() {
                fills[i + 1] = side;
                holding = !holding;
            }
        }
    }
    fills
}

pub fn demo() -> String {
    let mut out = String::new();
    // Synthetic close in ticks and final daily change for each instrument.
    for (id, (last, delta)) in [
        (9250, 125),
        (4310, -60),
        (6725, 75),
        (2890, -20),
        (7475, 150),
        (2550, 30),
        (23184, 212),
        (41935, -331),
        (13842, 426),
        (19615, -115),
    ]
    .into_iter()
    .enumerate()
    {
        let mut seed = id as u32 + 52;
        let mut noise = || {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            seed as f64 / u32::MAX as f64 - 0.5
        };
        let mut bars = Vec::new();
        let mut close = last;
        for day in 0..280 {
            let step = |n: f64| (n * last as f64).round() as i64;
            let trend = ((day as f64 / 8.0) + id as f64).cos() * 0.005 + 0.0006;
            let prev = if day == 0 {
                last - delta
            } else {
                close - step(trend + noise() * 0.033)
            };
            let open = prev + step(noise() * 0.009);
            bars.push([
                open,
                open.max(close) + step(0.006 + noise() * 0.01),
                open.min(close) - step(0.006 + noise() * 0.01),
                close,
                (55_000_000.0 * (1.1 + noise() * 1.55)) as i64,
            ]);
            close = prev;
        }
        bars.reverse();
        for ([o, h, l, c, v], fill) in bars.iter().zip(replay(&bars)) {
            writeln!(out, "{id},{o},{h},{l},{c},{v},{fill}").unwrap();
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn uses_prior_ranges_and_next_open() {
        let mut bars = vec![[10, 11, 9, 10, 1]; 20];
        bars.push([10, 13, 9, 12, 1]);
        assert_eq!(replay(&bars)[20], 2);
        bars.push([12, 13, 10, 11, 1]);
        bars.push([10, 10, 7, 8, 1]);
        bars.push([8, 9, 7, 8, 1]);
        assert_eq!(&replay(&bars)[20..], &[0, 1, 0, -1]);
        assert_eq!(replay(&bars[..19]), vec![0; 19]);
    }
    #[test]
    fn valid_bars() {
        for row in demo().lines() {
            let b: Vec<i64> = row.split(',').map(|s| s.parse().unwrap()).collect();
            assert!(b[3] > 0 && b[3] <= b[1].min(b[4]) && b[2] >= b[1].max(b[4]));
        }
    }
}
