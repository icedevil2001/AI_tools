//! On-disk cache of the previous scan + file checksums, so reruns only re-read what changed.
//! Compact varint encoding; written to a temp file then renamed, so a full disk never leaves a broken cache.
use crate::scan::{Entry, SumKey, Sums, NONE};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, BufReader, BufWriter, Read, Write};
use std::path::{Path, PathBuf};

const MAGIC: &[u8; 8] = b"DSKAN\x00\x00\x02";
const DIR: u8 = 1;
const FILE: u8 = 2;
const OTHER_DEV: u8 = 4;

/// One cache file per scanned root, e.g. ~/Library/Caches/disk_analyzer/<hash of root path>.bin
pub fn path_for(root: &Path) -> Option<PathBuf> {
    let home = PathBuf::from(std::env::var_os("HOME")?);
    let dir = if cfg!(target_os = "macos") { home.join("Library/Caches/disk_analyzer") } else { home.join(".cache/disk_analyzer") };
    let id = blake3::hash(root.as_os_str().as_encoded_bytes());
    Some(dir.join(format!("{}.bin", &id.to_hex()[..16])))
}

fn put(w: &mut impl Write, mut v: u64) -> io::Result<()> {
    loop {
        let b = (v & 0x7f) as u8;
        v >>= 7;
        if v == 0 {
            return w.write_all(&[b]);
        }
        w.write_all(&[b | 0x80])?;
    }
}

fn puti(w: &mut impl Write, v: i64) -> io::Result<()> {
    put(w, ((v << 1) ^ (v >> 63)) as u64)
}

fn get(r: &mut impl Read) -> io::Result<u64> {
    let (mut v, mut shift) = (0u64, 0);
    loop {
        let mut b = [0u8];
        r.read_exact(&mut b)?;
        v |= ((b[0] & 0x7f) as u64) << shift;
        if b[0] < 0x80 {
            return Ok(v);
        }
        shift += 7;
        if shift > 63 {
            return Err(io::ErrorKind::InvalidData.into());
        }
    }
}

fn geti(r: &mut impl Read) -> io::Result<i64> {
    let v = get(r)?;
    Ok(((v >> 1) as i64) ^ -((v & 1) as i64))
}

pub fn save(path: &Path, es: &[Entry], sums: &HashMap<SumKey, Sums>) -> io::Result<()> {
    fs::create_dir_all(path.parent().unwrap_or(Path::new(".")))?;
    let tmp = path.with_extension("tmp");
    let res = (|| -> io::Result<()> {
        let mut w = BufWriter::with_capacity(1 << 20, File::create(&tmp)?);
        w.write_all(MAGIC)?;
        let root_dev = es[0].dev;
        put(&mut w, root_dev)?;
        put(&mut w, es.len() as u64)?;
        for e in es {
            put(&mut w, e.name.len() as u64)?;
            w.write_all(e.name.as_bytes())?;
            let flags = (e.is_dir as u8 * DIR) | (e.is_file as u8 * FILE) | ((e.dev != root_dev) as u8 * OTHER_DEV);
            w.write_all(&[flags])?;
            if e.dev != root_dev {
                put(&mut w, e.dev)?;
            }
            put(&mut w, e.ino)?;
            if e.is_dir {
                // Folders are always re-stat'ed; only what's needed to tell whether they changed.
                put(&mut w, e.children.len() as u64)?;
                puti(&mut w, e.own_mtime)?;
            } else {
                put(&mut w, e.size / 512)?;
                put(&mut w, e.len)?;
                for t in [e.mtime, e.atime, e.btime] {
                    puti(&mut w, t)?;
                }
            }
        }
        put(&mut w, sums.len() as u64)?;
        for (&(dev, ino, len, mtime), s) in sums {
            for v in [dev, ino, len] {
                put(&mut w, v)?;
            }
            puti(&mut w, mtime)?;
            w.write_all(&s.partial)?;
            w.write_all(&[s.full.is_some() as u8])?;
            if let Some(f) = s.full {
                w.write_all(&f)?;
            }
        }
        w.into_inner().map_err(|e| e.into_error())?.sync_all()
    })();
    match res {
        Ok(()) => fs::rename(&tmp, path),
        Err(e) => {
            let _ = fs::remove_file(&tmp);
            Err(e)
        }
    }
}

pub fn load(path: &Path) -> io::Result<(Vec<Entry>, HashMap<SumKey, Sums>)> {
    let mut r = BufReader::with_capacity(1 << 20, File::open(path)?);
    let mut magic = [0u8; 8];
    r.read_exact(&mut magic)?;
    if &magic != MAGIC {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let root_dev = get(&mut r)?;
    let n = get(&mut r)? as usize;
    let mut es: Vec<Entry> = Vec::with_capacity(n);
    let mut stack: Vec<(u32, u64)> = vec![]; // (dir id, children still to read)
    for _ in 0..n {
        let parent = stack.last().map_or(NONE, |s| s.0);
        let mut name = vec![0u8; get(&mut r)? as usize];
        r.read_exact(&mut name)?;
        let mut flags = [0u8];
        r.read_exact(&mut flags)?;
        let flags = flags[0];
        let dev = if flags & OTHER_DEV != 0 { get(&mut r)? } else { root_dev };
        let ino = get(&mut r)?;
        let is_dir = flags & DIR != 0;
        let (mut kids, mut size, mut len, mut t) = (0, 0, 0, [0i64; 3]);
        let own_mtime = if is_dir {
            kids = get(&mut r)?;
            geti(&mut r)?
        } else {
            size = get(&mut r)? * 512;
            len = get(&mut r)?;
            for x in &mut t {
                *x = geti(&mut r)?;
            }
            t[0] * 1_000_000_000
        };
        let id = es.len() as u32;
        es.push(Entry {
            name: String::from_utf8(name).map_err(|_| io::Error::from(io::ErrorKind::InvalidData))?,
            parent,
            children: Vec::with_capacity(kids as usize),
            is_dir,
            is_file: flags & FILE != 0,
            size,
            len,
            files: (flags & FILE != 0) as u64,
            mtime: t[0],
            atime: t[1],
            btime: t[2],
            own_mtime,
            dev,
            ino,
            gone: false,
        });
        if let Some(top) = stack.last_mut() {
            es[top.0 as usize].children.push(id);
            top.1 -= 1;
        }
        if kids > 0 {
            stack.push((id, kids));
        }
        while stack.last().is_some_and(|s| s.1 == 0) {
            stack.pop();
        }
    }
    let mut sums = HashMap::new();
    for _ in 0..get(&mut r)? {
        let (dev, ino, len) = (get(&mut r)?, get(&mut r)?, get(&mut r)?);
        let mtime = geti(&mut r)?;
        let mut partial = [0u8; 32];
        r.read_exact(&mut partial)?;
        let mut has_full = [0u8];
        r.read_exact(&mut has_full)?;
        let full = if has_full[0] == 1 {
            let mut f = [0u8; 32];
            r.read_exact(&mut f)?;
            Some(f)
        } else {
            None
        };
        sums.insert((dev, ino, len, mtime), Sums { partial, full });
    }
    Ok((es, sums))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scan::{find_dups, scan, DupMode};

    #[test]
    fn roundtrip() {
        let d = std::env::temp_dir().join(format!("disk_analyzer_cache_{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(d.join("x/y")).unwrap();
        fs::write(d.join("x/y/f1"), vec![7u8; 100_000]).unwrap();
        fs::write(d.join("x/f2"), vec![7u8; 100_000]).unwrap();
        let es = scan(&d, true, &[]).unwrap();
        let mut sums = HashMap::new();
        assert_eq!(find_dups(&es, 1, DupMode::Full, &mut sums).len(), 1);
        let file = d.join("cache.bin");
        save(&file, &es, &sums).unwrap();
        let (back, sums2) = load(&file).unwrap();
        assert_eq!(back.len(), es.len());
        for (a, b) in es.iter().zip(&back) {
            assert_eq!((&a.name, a.parent, &a.children, a.ino), (&b.name, b.parent, &b.children, b.ino));
        }
        assert_eq!(sums2.len(), sums.len());
        assert!(sums2.values().all(|s| s.full.is_some()));
        fs::remove_dir_all(&d).unwrap();
    }
}
