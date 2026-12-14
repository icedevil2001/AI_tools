//! Parallel filesystem scan (optionally incremental from a cached tree) + duplicate detection.
use rayon::prelude::*;
use std::collections::{HashMap, HashSet};
use std::fs::{self, File, FileTimes};
use std::io::{self, Read};
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
use std::time::{Duration, UNIX_EPOCH};

pub static SCANNED: AtomicU64 = AtomicU64::new(0);
pub static REUSED: AtomicU64 = AtomicU64::new(0);
pub static HASHED: AtomicU64 = AtomicU64::new(0);
pub const NONE: u32 = u32::MAX;
const PARTIAL: u64 = 64 * 1024;
/// Files at least this big are re-checked even inside an unchanged folder: big files that grow in
/// place (disk images, databases, VM/Docker disks) don't change their folder's modified time.
const RESTAT: u64 = 64 << 20;
/// Folder names whose contents are regenerated automatically by apps/tools.
const CACHE_NAMES: &[&str] = &[
    "node_modules", ".cache", "Caches", "DerivedData", "__pycache__", ".gradle", ".npm",
    ".pnpm-store", ".venv", ".Trash",
];

#[derive(Clone)]
pub struct Entry {
    pub name: String, // root entry holds the full root path
    pub parent: u32,
    pub children: Vec<u32>, // sorted biggest first
    pub is_dir: bool,
    pub is_file: bool,
    pub size: u64, // bytes on disk; dirs: everything inside
    pub len: u64,  // apparent length, used to match duplicates
    pub files: u64,
    pub mtime: i64,     // dirs: newest modification inside
    pub atime: i64,     // dirs: size-weighted access time of contents (scanning bumps a dir's own atime)
    pub btime: i64,     // created
    pub own_mtime: i64, // own mtime in ns; for a dir it changes when entries are added/removed/renamed
    pub dev: u64,
    pub ino: u64,
    pub gone: bool, // moved to Trash during this session
}

/// Checksum cache key: a file with the same device, inode, length and mtime has the same content.
pub type SumKey = (u64, u64, u64, i64);
#[derive(Clone, Copy)]
pub struct Sums {
    pub partial: [u8; 32],
    pub full: Option<[u8; 32]>,
}

pub fn sum_key(e: &Entry) -> SumKey {
    (e.dev, e.ino, e.len, e.mtime)
}

#[derive(Clone, Copy, PartialEq)]
pub enum DupMode {
    Off,
    Quick, // only files with the same name, size and modified date are checksummed
    Full,  // every set of same-size files is checksummed
}

struct Node {
    e: Entry,
    kids: Vec<Node>,
}

fn leaf(name: String, md: &fs::Metadata) -> Node {
    let btime = md.created().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs() as i64);
    let e = Entry {
        name,
        parent: NONE,
        children: vec![],
        is_dir: md.is_dir(),
        is_file: md.is_file(),
        size: md.blocks() * 512,
        len: md.len(),
        files: md.is_file() as u64,
        mtime: md.mtime(),
        atime: md.atime(),
        btime,
        own_mtime: md.mtime() * 1_000_000_000 + md.mtime_nsec(),
        dev: md.dev(),
        ino: md.ino(),
        gone: false,
    };
    Node { e, kids: vec![] }
}

struct Ctx<'a> {
    old: &'a [Entry], // previous scan, empty if none
    root_dev: Option<u64>,
}

impl Ctx<'_> {
    fn descend(&self, md: &fs::Metadata) -> bool {
        md.is_dir() && self.root_dev.map_or(true, |dev| dev == md.dev())
    }
}

// ponytail: hard-linked files are counted once per link in folder totals; fine for a home dir.
fn walk(path: &Path, mut n: Node, ctx: &Ctx, cached: Option<u32>) -> Node {
    let unchanged = cached.filter(|&c| {
        let o = &ctx.old[c as usize];
        o.is_dir && o.own_mtime == n.e.own_mtime && o.ino == n.e.ino
    });
    n.kids = if let Some(c) = unchanged {
        // Same entries as last time: reuse small files as cached, only stat sub-folders and big files.
        ctx.old[c as usize]
            .children
            .par_iter()
            .filter_map(|&k| {
                let o = &ctx.old[k as usize];
                SCANNED.fetch_add(1, Relaxed);
                if !o.is_dir && o.len < RESTAT {
                    REUSED.fetch_add(1, Relaxed);
                    let e = Entry { parent: NONE, children: vec![], ..o.clone() };
                    return Some(Node { e, kids: vec![] });
                }
                let p = path.join(&o.name);
                let md = fs::symlink_metadata(&p).ok()?;
                let child = leaf(o.name.clone(), &md);
                Some(if ctx.descend(&md) { walk(&p, child, ctx, Some(k)) } else { child })
            })
            .collect()
    } else {
        let Ok(rd) = fs::read_dir(path) else { return n };
        let by_name: HashMap<&str, u32> = cached
            .map(|c| ctx.old[c as usize].children.iter().map(|&k| (ctx.old[k as usize].name.as_str(), k)).collect())
            .unwrap_or_default();
        let items: Vec<fs::DirEntry> = rd.flatten().collect();
        items
            .into_par_iter()
            .filter_map(|d| {
                let md = d.metadata().ok()?; // does not follow symlinks
                SCANNED.fetch_add(1, Relaxed);
                let name = d.file_name().to_string_lossy().into_owned();
                let prev = by_name.get(name.as_str()).copied();
                let child = leaf(name, &md);
                Some(if ctx.descend(&md) { walk(&d.path(), child, ctx, prev) } else { child })
            })
            .collect()
    };
    for k in &n.kids {
        n.e.size += k.e.size;
        n.e.files += k.e.files;
        n.e.mtime = n.e.mtime.max(k.e.mtime);
    }
    // Size-weighted: one small file opened today shouldn't make 20 GB of untouched data look "active".
    let total: i128 = n.kids.iter().map(|k| k.e.size as i128).sum();
    if total > 0 {
        n.e.atime = (n.kids.iter().map(|k| k.e.size as i128 * k.e.atime as i128).sum::<i128>() / total) as i64;
    } else if let Some(a) = n.kids.iter().map(|k| k.e.atime).max() {
        n.e.atime = a;
    }
    n
}

fn flatten(n: Node, parent: u32, out: &mut Vec<Entry>) -> u32 {
    let id = out.len() as u32;
    let Node { mut e, mut kids } = n;
    e.parent = parent;
    out.push(e);
    kids.sort_by(|a, b| b.e.size.cmp(&a.e.size));
    let ch = kids.into_iter().map(|k| flatten(k, id, out)).collect();
    out[id as usize].children = ch;
    id
}

/// Scan `root` using all cores. With `old` (a previous scan of the same root), folders whose own
/// modified time is unchanged are not re-listed. Entries come out in pre-order (parent before children).
pub fn scan(root: &Path, one_fs: bool, old: &[Entry]) -> io::Result<Vec<Entry>> {
    let md = fs::symlink_metadata(root)?;
    let name = root.to_string_lossy().into_owned();
    let cached = (old.first().map(|o| o.name == name) == Some(true)).then_some(0);
    let n = leaf(name, &md);
    let ctx = Ctx { old, root_dev: one_fs.then(|| md.dev()) };
    let n = if md.is_dir() { walk(root, n, &ctx, cached) } else { n };
    let mut out = Vec::new();
    flatten(n, NONE, &mut out);
    Ok(out)
}

pub fn path_of(es: &[Entry], mut id: u32) -> PathBuf {
    let mut parts = vec![];
    while id != NONE {
        parts.push(es[id as usize].name.as_str());
        id = es[id as usize].parent;
    }
    parts.iter().rev().collect()
}

/// true for cache folders (by name or a CACHEDIR.TAG file, as cargo etc. write) and everything inside them.
pub fn cache_flags(es: &[Entry]) -> Vec<bool> {
    let mut c = vec![false; es.len()];
    for (i, e) in es.iter().enumerate() {
        c[i] = (e.parent != NONE && c[e.parent as usize])
            || (e.is_dir
                && (CACHE_NAMES.contains(&e.name.as_str())
                    || e.children.iter().any(|&k| es[k as usize].name == "CACHEDIR.TAG")));
    }
    c
}

fn checksum(path: &Path, limit: u64, atime: i64) -> Option<[u8; 32]> {
    let f = File::open(path).ok()?;
    let mut h = blake3::Hasher::new();
    if limit == u64::MAX {
        // Whole file: memory-map it and hash on all cores (small files fall back to plain reads inside blake3).
        // ponytail: mmap can SIGBUS if another program truncates the file mid-hash; switch to chunked reads if that ever bites.
        h.update_mmap_rayon(path).ok()?;
    } else {
        io::copy(&mut (&f).take(limit), &mut h).ok()?;
    }
    // Reading bumps "last accessed"; put the original back so the tool doesn't lie on its next run.
    let _ = f.set_times(FileTimes::new().set_accessed(UNIX_EPOCH + Duration::from_secs(atime.max(0) as u64)));
    HASHED.fetch_add(1, Relaxed);
    Some(*h.finalize().as_bytes())
}

/// Split candidate groups by (length, checksum), checksumming in parallel and reusing cached sums.
fn refine(es: &[Entry], groups: Vec<Vec<u32>>, full: bool, sums: &mut HashMap<SumKey, Sums>) -> Vec<Vec<u32>> {
    let cache = &*sums;
    let done: Vec<(u32, [u8; 32], bool)> = groups
        .into_par_iter()
        .flatten()
        .filter_map(|id| {
            let e = &es[id as usize];
            let hit = cache.get(&sum_key(e)).and_then(|s| if full { s.full } else { Some(s.partial) });
            match hit {
                Some(h) => Some((id, h, false)),
                None => checksum(&path_of(es, id), if full { u64::MAX } else { PARTIAL }, e.atime).map(|h| (id, h, true)),
            }
        })
        .collect();
    let mut m: HashMap<(u64, [u8; 32]), Vec<u32>> = HashMap::new();
    for (id, h, fresh) in done {
        let e = &es[id as usize];
        if fresh {
            let s = sums.entry(sum_key(e)).or_insert(Sums { partial: h, full: None });
            if full { s.full = Some(h) } else { s.partial = h }
        }
        if e.len <= PARTIAL {
            sums.get_mut(&sum_key(e)).map(|s| s.full = Some(s.partial)); // small file: partial is the whole file
        }
        m.entry((e.len, h)).or_default().push(id);
    }
    m.into_values().filter(|g| g.len() > 1).collect()
}

/// Groups of identical files ≥ `min_len`, oldest copy first, groups ordered by space wasted.
/// `sums` is the checksum cache: used, filled in, and pruned to files that still exist.
pub fn find_dups(es: &[Entry], min_len: u64, mode: DupMode, sums: &mut HashMap<SumKey, Sums>) -> Vec<Vec<u32>> {
    let min_len = min_len.max(1);
    // size == 0 with len > 0: cloud-only (iCloud/Dropbox "dataless") or sparse. Reading one makes macOS download it,
    // and deleting a copy frees nothing locally, so never checksum those.
    let cand = |e: &Entry| e.is_file && e.len >= min_len && e.size > 0;
    let live: HashSet<SumKey> = es.iter().filter(|e| cand(e)).map(sum_key).collect();
    sums.retain(|k, _| live.contains(k)); // forget deleted / changed files
    if mode == DupMode::Off {
        return vec![];
    }
    let mut by_key: HashMap<(&str, u64, i64), Vec<u32>> = HashMap::new();
    for (i, e) in es.iter().enumerate() {
        if cand(e) {
            let k = if mode == DupMode::Quick { (e.name.as_str(), e.len, e.mtime) } else { ("", e.len, 0) };
            by_key.entry(k).or_default().push(i as u32);
        }
    }
    let key = |i: &u32| (es[*i as usize].dev, es[*i as usize].ino);
    let groups = by_key
        .into_values()
        .filter_map(|mut g| {
            g.sort_by_key(key);
            g.dedup_by_key(|i| key(i)); // hard links are one file on disk, deleting one frees nothing
            (g.len() > 1).then_some(g)
        })
        .collect();
    let partial = refine(es, groups, false, sums);
    let mut groups = refine(es, partial, true, sums);
    for g in &mut groups {
        g.sort_by_key(|&i| es[i as usize].btime);
    }
    groups.sort_by_key(|g| std::cmp::Reverse(es[g[0] as usize].size * (g.len() as u64 - 1)));
    groups
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dups_caches_atime_and_incremental() {
        let d = std::env::temp_dir().join(format!("disk_analyzer_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(d.join("node_modules")).unwrap();
        fs::create_dir_all(d.join("sub")).unwrap();
        let a: Vec<u8> = (0..2_000_000u32).map(|i| (i % 251) as u8).collect();
        let mut c = a.clone();
        *c.last_mut().unwrap() ^= 1; // same size + same first 64 KB, different tail
        fs::write(d.join("a"), &a).unwrap();
        fs::write(d.join("b"), &a).unwrap();
        fs::write(d.join("c"), &c).unwrap();
        fs::hard_link(d.join("a"), d.join("a_link")).unwrap();
        fs::write(d.join("node_modules/x"), b"x").unwrap();
        for s in ["s1", "s2"] {
            File::create(d.join(s)).unwrap().set_len(3_000_000).unwrap(); // 0 blocks on disk, like a cloud-only file
        }
        let old_t = UNIX_EPOCH + Duration::from_secs(1_000_000_000);
        File::open(d.join("b")).unwrap().set_times(FileTimes::new().set_accessed(old_t)).unwrap();

        let es = scan(&d, true, &[]).unwrap();
        assert_eq!(es[0].files, 7);
        let mut sums = HashMap::new();
        let groups = find_dups(&es, 1, DupMode::Full, &mut sums);
        assert_eq!(groups.len(), 1, "only a/b: a_link is a's inode, s1/s2 hold no local data");
        let names: Vec<&str> = groups[0].iter().map(|&i| es[i as usize].name.as_str()).collect();
        assert!(names.len() == 2 && names.contains(&"b") && !names.contains(&"c"));
        assert!(find_dups(&es, 1, DupMode::Quick, &mut sums).is_empty(), "quick mode needs matching names");
        let x = es.iter().position(|e| e.name == "x").unwrap();
        assert!(cache_flags(&es)[x]);
        assert_eq!(fs::metadata(d.join("b")).unwrap().atime(), 1_000_000_000, "checksumming must not bump atime");

        // Rerun with cached sums: nothing is read again.
        let before = HASHED.load(Relaxed);
        assert_eq!(find_dups(&es, 1, DupMode::Full, &mut sums).len(), 1);
        assert_eq!(HASHED.load(Relaxed), before);

        // Incremental rescan: picks up a new file and a deleted one, prunes the deleted file's checksum.
        fs::write(d.join("sub/new"), b"new").unwrap();
        fs::remove_file(d.join("b")).unwrap();
        let es2 = scan(&d, true, &es).unwrap();
        assert!(es2.iter().any(|e| e.name == "new") && !es2.iter().any(|e| e.name == "b"));
        assert_eq!(es2[0].files, 7);
        assert!(find_dups(&es2, 1, DupMode::Full, &mut sums).is_empty());
        assert!(sums.keys().all(|k| es2.iter().any(|e| sum_key(e) == *k)));
        fs::remove_dir_all(&d).unwrap();
    }
}
