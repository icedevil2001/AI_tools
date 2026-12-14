mod cache;
mod export;
mod scan;

use ratatui::crossterm::event::{self, Event, KeyCode, KeyEventKind};
use ratatui::prelude::*;
use ratatui::widgets::{Block, Cell, Clear, Paragraph, Row, Table, TableState, Tabs, Wrap};
use scan::{path_of, Entry, NONE};
use std::cmp::Reverse;
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::Ordering::Relaxed;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const USAGE: &str = "disk_analyzer [PATH] [options]
  PATH              folder to scan (default: your home folder)
  --dups MODE       quick (default): checksum only files with the same name, size and modified date
                    full: checksum every set of same-size files (finds renamed copies too)
                    off:  skip duplicate detection
  --min-dup-mb N    only look for duplicates at least this big (default 1)
  --stale-days N    files not opened for this many days are 'stale' (default 365)
  --rescan          ignore the cached scan and stat everything (cached checksums are still used)
  --no-cache        neither read nor write the cache
  --export FILE     write every entry to FILE (.tsv = tab-separated, anything else = CSV)
  --html FILE       write an interactive treemap you open in a browser
  --no-ui           don't open the terminal UI (implied by --export / --html)
  --cross-fs        also descend into other mounted volumes
Cache: ~/Library/Caches/disk_analyzer (one file per scanned folder). Folders whose contents
didn't change since the last run aren't re-listed, so reruns are much faster.";
const VIEWS: [&str; 5] = ["Browse", "Largest files", "Duplicates", "Stale", "Marked"];
const SORTS: [&str; 4] = ["size", "oldest modified", "oldest accessed", "name"];
const HELP: &str = "↑↓ move  ⏎ open/jump  ← up  1-5/Tab view  s sort  d delete  b backup  i keep  u unmark  A auto-mark dups  o Finder  x apply  q quit";
const TOP_N: usize = 2000;

#[derive(Clone, Copy, PartialEq)]
enum Mark {
    Delete,
    Backup,
    Keep,
}

#[derive(Clone, Copy)]
enum Item {
    E(u32),
    Group(usize),
}

enum Tag {
    Dup(u32),
    Orig(usize),
    Cache,
    Stale,
    Active,
    Plain,
}

fn hs(b: u64) -> String {
    const U: [&str; 5] = ["B", "KB", "MB", "GB", "TB"];
    let (mut v, mut u) = (b as f64, 0);
    while v >= 1024.0 && u < 4 {
        v /= 1024.0;
        u += 1;
    }
    if u == 0 { format!("{b} B") } else { format!("{v:.1} {}", U[u]) }
}

fn age(now: i64, t: i64) -> String {
    if t <= 0 {
        return "-".into();
    }
    match (now - t).max(0) / 86400 {
        0 => "today".into(),
        d @ 1..=59 => format!("{d}d"),
        d @ 60..=729 => format!("{}mo", d / 30),
        d => format!("{}y", d / 365),
    }
}

fn bar(size: u64, denom: u64, w: u64) -> String {
    const P: [&str; 8] = [" ", "▏", "▎", "▍", "▌", "▋", "▊", "▉"];
    let units = (size as u128 * w as u128 * 8 / denom.max(1) as u128) as u64;
    let full = (units / 8).min(w);
    let mut s = "█".repeat(full as usize);
    if full < w {
        s.push_str(P[(units % 8) as usize]);
    }
    s
}

struct App {
    es: Vec<Entry>,
    dups: Vec<Vec<u32>>,
    dup_of: HashMap<u32, usize>,
    cache: Vec<bool>,
    largest: Vec<u32>,
    stale: Vec<u32>,
    marks: HashMap<u32, Mark>,
    view: usize,
    sort: usize,
    cwd: u32,
    sel: [TableState; 5],
    now: i64,
    stale_secs: i64,
    confirm: bool,
    msg: String,
}

impl App {
    fn new(es: Vec<Entry>, dups: Vec<Vec<u32>>, stale_days: i64) -> Self {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs() as i64;
        let stale_secs = stale_days * 86400;
        let dup_of = dups.iter().enumerate().flat_map(|(g, ids)| ids.iter().map(move |&i| (i, g))).collect();
        let cache = scan::cache_flags(&es);
        let mut files: Vec<u32> = (0..es.len() as u32).filter(|&i| es[i as usize].is_file).collect();
        files.sort_by_key(|&i| Reverse(es[i as usize].size));
        let stale = files.iter().copied().filter(|&i| now - es[i as usize].atime > stale_secs).take(TOP_N).collect();
        files.truncate(TOP_N);
        let (view, sort, cwd, confirm) = (0, 0, 0, false);
        Self { es, dups, dup_of, cache, largest: files, stale, marks: HashMap::new(), view, sort, cwd, sel: Default::default(), now, stale_secs, confirm, msg: String::new() }
    }

    fn e(&self, id: u32) -> &Entry {
        &self.es[id as usize]
    }

    fn live(&self, g: usize) -> Vec<u32> {
        self.dups[g].iter().copied().filter(|&i| !self.e(i).gone).collect()
    }

    fn rel(&self, id: u32) -> String {
        let p = path_of(&self.es, id);
        match p.strip_prefix(&self.es[0].name) {
            Ok(r) if !r.as_os_str().is_empty() => r.display().to_string(),
            _ => p.display().to_string(),
        }
    }

    fn ago(&self, t: i64) -> String {
        match age(self.now, t) {
            a if a == "-" || a == "today" => a,
            a => a + " ago",
        }
    }

    fn tag(&self, id: u32) -> Tag {
        if let Some(&g) = self.dup_of.get(&id) {
            let live = self.live(g);
            if live.len() > 1 {
                return if live[0] == id { Tag::Orig(live.len()) } else { Tag::Dup(live[0]) };
            }
        }
        let idle = self.now - self.e(id).atime;
        if self.cache[id as usize] {
            Tag::Cache
        } else if idle > self.stale_secs {
            Tag::Stale
        } else if idle < 30 * 86400 {
            Tag::Active
        } else {
            Tag::Plain
        }
    }

    fn tag_style(t: &Tag) -> (&'static str, Color) {
        match t {
            Tag::Dup(_) => ("dup", Color::Magenta),
            Tag::Orig(_) => ("orig", Color::LightMagenta),
            Tag::Cache => ("cache", Color::Yellow),
            Tag::Stale => ("stale", Color::Blue),
            Tag::Active => ("active", Color::Green),
            Tag::Plain => ("", Color::Reset),
        }
    }

    fn advice(&self, id: u32) -> String {
        match self.tag(id) {
            Tag::Dup(o) => format!("Duplicate: an identical copy is kept at {}. Safe to delete.", self.rel(o)),
            Tag::Orig(n) => format!("Oldest of {n} identical copies: keep this one; A marks the others for deletion."),
            Tag::Cache => "Cache / build output: apps regenerate it. Safe to delete.".into(),
            Tag::Stale => format!("Most of this not opened for {}: candidate to move to a backup drive.", age(self.now, self.e(id).atime)),
            Tag::Active => "Opened in the last 30 days: probably important, keep.".into(),
            Tag::Plain => String::new(),
        }
    }

    fn rows(&self) -> Vec<Item> {
        let mut ids: Vec<u32> = match self.view {
            0 => self.e(self.cwd).children.clone(),
            1 => self.largest.clone(),
            2 => {
                let mut out = vec![];
                for g in 0..self.dups.len() {
                    let live = self.live(g);
                    if live.len() > 1 {
                        out.push(Item::Group(g));
                        out.extend(live.into_iter().map(Item::E));
                    }
                }
                return out;
            }
            3 => self.stale.clone(),
            _ => self.marks.keys().copied().collect(),
        };
        ids.retain(|&i| !self.e(i).gone);
        let es = &self.es;
        match self.sort {
            0 => ids.sort_by_key(|&i| Reverse(es[i as usize].size)),
            1 => ids.sort_by_key(|&i| es[i as usize].mtime),
            2 => ids.sort_by_key(|&i| es[i as usize].atime),
            _ => ids.sort_by_key(|&i| es[i as usize].name.to_lowercase()),
        }
        ids.into_iter().map(Item::E).collect()
    }

    fn select(&mut self, id: u32) {
        let pos = self.rows().iter().position(|r| matches!(r, Item::E(i) if *i == id));
        self.sel[self.view].select(pos.or(Some(0)));
    }

    fn marked(&self, m: Mark) -> (usize, u64) {
        let ids: Vec<u32> = self.marks.iter().filter(|(_, v)| **v == m).map(|(&i, _)| i).collect();
        (ids.len(), ids.iter().map(|&i| self.e(i).size).sum())
    }

    fn draw(&mut self, f: &mut Frame) {
        let [tabs_a, sum_a, table_a, detail_a, help_a] = Layout::vertical([
            Constraint::Length(1),
            Constraint::Length(1),
            Constraint::Min(5),
            Constraint::Length(6),
            Constraint::Length(1),
        ])
        .areas(f.area());
        let rows = self.rows();
        let st = &mut self.sel[self.view];
        st.select(if rows.is_empty() { None } else { Some(st.selected().unwrap_or(0).min(rows.len() - 1)) });

        let tabs = VIEWS.iter().enumerate().map(|(i, v)| format!("{} {v}", i + 1));
        f.render_widget(Tabs::new(tabs).select(self.view).highlight_style(Style::new().black().on_cyan()), tabs_a);

        let waste: u64 = (0..self.dups.len())
            .map(|g| {
                let l = self.live(g);
                l.len().saturating_sub(1) as u64 * l.first().map_or(0, |&i| self.e(i).size)
            })
            .sum();
        let root = self.e(0);
        f.render_widget(
            Line::from(vec![
                format!(" {} · {} in {} files · ", root.name, hs(root.size), root.files).into(),
                Span::styled(format!("duplicates waste {}", hs(waste)), Color::Magenta),
                " · marked: ".into(),
                Span::styled(format!("delete {}", hs(self.marked(Mark::Delete).1)), Color::Red),
                " / ".into(),
                Span::styled(format!("backup {}", hs(self.marked(Mark::Backup).1)), Color::Cyan),
            ]),
            sum_a,
        );

        let denom = match self.view {
            0 => self.e(self.cwd).size,
            _ => rows.iter().filter_map(|r| if let Item::E(i) = r { Some(self.e(*i).size) } else { None }).max().unwrap_or(0),
        };
        let trows: Vec<Row> = rows
            .iter()
            .map(|it| match *it {
                Item::Group(g) => {
                    let l = self.live(g);
                    let sz = self.e(l[0]).size;
                    let txt = format!("── {} identical copies · {} reclaimable", l.len(), hs(sz * (l.len() as u64 - 1)));
                    Row::new(vec![Cell::from(""), Cell::from(Line::from(hs(sz)).right_aligned()), Cell::from(""), Cell::from(txt)])
                        .style(Style::new().bold().magenta())
                }
                Item::E(id) => {
                    let e = self.e(id);
                    let (tl, tc) = Self::tag_style(&self.tag(id));
                    let mark = match self.marks.get(&id) {
                        Some(Mark::Delete) => Span::styled("D", Color::Red),
                        Some(Mark::Backup) => Span::styled("B", Color::Cyan),
                        Some(Mark::Keep) => Span::styled("K", Color::Green),
                        None => Span::raw(" "),
                    };
                    let mut name = if self.view == 0 { e.name.clone() } else { self.rel(id) };
                    if e.is_dir {
                        name.push('/');
                    }
                    Row::new(vec![
                        Cell::from(mark),
                        Cell::from(Line::from(hs(e.size)).right_aligned()),
                        Cell::from(Span::styled(bar(e.size, denom, 10), Color::Cyan)),
                        Cell::from(Span::styled(name, if e.is_dir { Style::new().bold() } else { Style::new() })),
                        Cell::from(age(self.now, e.mtime)),
                        Cell::from(age(self.now, e.atime)),
                        Cell::from(age(self.now, e.btime)),
                        Cell::from(Span::styled(tl, tc)),
                    ])
                }
            })
            .collect();
        let title = match self.view {
            0 => format!(" {} · sort: {} ", path_of(&self.es, self.cwd).display(), SORTS[self.sort]),
            2 => " Duplicates · oldest copy first ".to_string(),
            v => format!(" {} · {} items · sort: {} ", VIEWS[v], rows.len(), SORTS[self.sort]),
        };
        let widths = [1, 9, 10, 0, 8, 8, 8, 6].map(|w| if w == 0 { Constraint::Fill(1) } else { Constraint::Length(w) });
        let table = Table::new(trows, widths)
            .header(Row::new(["", "Size", "", "Name", "Modified", "Accessed", "Created", "Tag"]).style(Style::new().bold().underlined()))
            .block(Block::bordered().title(title))
            .row_highlight_style(Style::new().on_dark_gray());
        f.render_stateful_widget(table, table_a, &mut self.sel[self.view]);

        let mut detail: Vec<Line> = match self.sel[self.view].selected().and_then(|i| rows.get(i)).copied() {
            Some(Item::E(id)) => {
                let e = self.e(id);
                let files = if e.is_dir { format!(" · {} files", e.files) } else { String::new() };
                vec![
                    Line::from(path_of(&self.es, id).display().to_string()).bold(),
                    Line::from(format!(
                        "{} on disk{files} · created {} · modified {} · {} {}",
                        hs(e.size),
                        self.ago(e.btime),
                        self.ago(e.mtime),
                        if e.is_dir { "most data last accessed" } else { "last accessed" },
                        self.ago(e.atime)
                    )),
                    Line::from(Span::styled(self.advice(id), Self::tag_style(&self.tag(id)).1)),
                ]
            }
            Some(Item::Group(_)) => vec![
                Line::from("Identical files (same size and same BLAKE3 content hash). The oldest copy is listed first."),
                Line::from("A marks every copy except the oldest (or the one you marked keep with i) for deletion."),
            ],
            None => vec![],
        };
        if !self.msg.is_empty() {
            detail.push(Line::from(self.msg.clone()).yellow());
        }
        f.render_widget(Paragraph::new(detail).block(Block::bordered()), detail_a);
        f.render_widget(Paragraph::new(HELP).dark_gray(), help_a);

        if self.confirm {
            let ((nd, sd), (nb, sb)) = (self.marked(Mark::Delete), self.marked(Mark::Backup));
            let a = f.area();
            let (w, h) = (64.min(a.width), 7.min(a.height));
            let r = Rect::new(a.x + (a.width - w) / 2, a.y + (a.height - h) / 2, w, h);
            let text = vec![
                Line::from(format!("Move {nd} item(s) ({}) to the Trash.", hs(sd))),
                Line::from(format!("Write {nb} item(s) ({}) to backup_list.txt.", hs(sb))),
                Line::from(""),
                Line::from("y = go ahead · any other key = cancel").bold(),
            ];
            f.render_widget(Clear, r);
            f.render_widget(Paragraph::new(text).wrap(Wrap { trim: true }).block(Block::bordered().title(" Apply marks? ").red()), r);
        }
    }

    /// Returns true to quit.
    fn key(&mut self, k: KeyCode) -> bool {
        use KeyCode::*;
        if self.confirm {
            self.confirm = false;
            if k == Char('y') { self.apply() } else { self.msg = "Cancelled.".into() }
            return false;
        }
        self.msg.clear();
        let rows = self.rows();
        let cur = self.sel[self.view].selected().unwrap_or(0);
        let id = match rows.get(cur) {
            Some(Item::E(i)) => Some(*i),
            _ => None,
        };
        let last = rows.len().saturating_sub(1);
        let mv = match k {
            Down | Char('j') => Some(cur + 1),
            Up | Char('k') => Some(cur.saturating_sub(1)),
            PageDown => Some(cur + 20),
            PageUp => Some(cur.saturating_sub(20)),
            Home | Char('g') => Some(0),
            End | Char('G') => Some(last),
            _ => None,
        };
        if let Some(m) = mv {
            self.sel[self.view].select(Some(m.min(last)));
            return false;
        }
        match k {
            Char('q') | Esc => return true,
            Char(c @ '1'..='5') => self.view = c as usize - '1' as usize,
            Tab => self.view = (self.view + 1) % VIEWS.len(),
            BackTab => self.view = (self.view + VIEWS.len() - 1) % VIEWS.len(),
            Char('s') => self.sort = (self.sort + 1) % SORTS.len(),
            Enter | Right | Char('l') => {
                if let Some(id) = id {
                    if self.view == 0 {
                        if self.e(id).is_dir {
                            self.cwd = id;
                            self.sel[0].select(Some(0));
                        }
                    } else if self.e(id).parent != NONE {
                        self.view = 0;
                        self.cwd = self.e(id).parent;
                        self.select(id);
                    }
                }
            }
            Left | Backspace | Char('h') => {
                if self.view == 0 && self.e(self.cwd).parent != NONE {
                    let prev = self.cwd;
                    self.cwd = self.e(prev).parent;
                    self.select(prev);
                }
            }
            Char('d') => self.mark(id, Mark::Delete, cur),
            Char('b') => self.mark(id, Mark::Backup, cur),
            Char('i') => self.mark(id, Mark::Keep, cur),
            Char('u') => {
                if let Some(id) = id {
                    self.marks.remove(&id);
                }
            }
            Char('A') => self.auto_mark(),
            Char('o') => {
                if let Some(id) = id {
                    let p = path_of(&self.es, id);
                    let mut cmd = if cfg!(target_os = "macos") {
                        let mut c = Command::new("open");
                        c.arg("-R").arg(&p);
                        c
                    } else {
                        let mut c = Command::new("xdg-open");
                        c.arg(p.parent().unwrap_or(&p));
                        c
                    };
                    if let Err(e) = cmd.stdout(Stdio::null()).stderr(Stdio::null()).spawn() {
                        self.msg = format!("Could not open: {e}");
                    }
                }
            }
            Char('x') => {
                if self.marks.values().any(|m| *m != Mark::Keep) {
                    self.confirm = true;
                } else {
                    self.msg = "Nothing marked for delete (d) or backup (b) yet.".into();
                }
            }
            _ => {}
        }
        false
    }

    fn mark(&mut self, id: Option<u32>, m: Mark, cur: usize) {
        let Some(id) = id else { return };
        if self.marks.get(&id) == Some(&m) {
            self.marks.remove(&id);
        } else {
            self.marks.insert(id, m);
        }
        if self.view != 4 {
            self.sel[self.view].select(Some(cur + 1)); // clamped on next draw
        }
    }

    fn auto_mark(&mut self) {
        let mut n = 0;
        for g in 0..self.dups.len() {
            let live = self.live(g);
            if live.len() < 2 {
                continue;
            }
            let keep = live.iter().copied().find(|i| self.marks.get(i) == Some(&Mark::Keep)).unwrap_or(live[0]);
            for &i in &live {
                if i != keep && self.marks.get(&i) != Some(&Mark::Keep) {
                    self.marks.insert(i, Mark::Delete);
                    n += 1;
                }
            }
        }
        self.msg = format!("Marked {n} duplicate copies for deletion (one copy of each kept). Review in view 5, then press x.");
    }

    fn under_deleted(&self, id: u32) -> bool {
        let mut p = self.e(id).parent;
        while p != NONE {
            if self.marks.get(&p) == Some(&Mark::Delete) {
                return true;
            }
            p = self.e(p).parent;
        }
        false
    }

    fn remove(&mut self, id: u32) {
        let (size, files) = (self.e(id).size, self.e(id).files);
        let mut stack = vec![id];
        while let Some(i) = stack.pop() {
            let e = &mut self.es[i as usize];
            e.gone = true;
            stack.extend_from_slice(&e.children);
        }
        let mut p = self.e(id).parent;
        while p != NONE {
            let e = &mut self.es[p as usize];
            e.size = e.size.saturating_sub(size);
            e.files = e.files.saturating_sub(files);
            p = e.parent;
        }
    }

    fn apply(&mut self) {
        let mut msg = vec![];
        let backup: Vec<u32> = self.marks.iter().filter(|(_, m)| **m == Mark::Backup).map(|(&i, _)| i).collect();
        if !backup.is_empty() {
            let text: String = backup.iter().map(|&i| path_of(&self.es, i).display().to_string() + "\n").collect();
            let out = std::env::current_dir().unwrap_or_default().join("backup_list.txt");
            msg.push(match std::fs::write(&out, text) {
                Ok(()) => format!("Wrote {} paths to {}", backup.len(), out.display()),
                Err(e) => format!("Could not write backup list: {e}"),
            });
        }
        // Trash only, never a permanent delete. Skip items whose folder is already going.
        let del: Vec<u32> = self.marks.iter().filter(|(&i, m)| **m == Mark::Delete && !self.under_deleted(i)).map(|(&i, _)| i).collect();
        let (mut ok, mut failed, mut freed) = (0, 0, 0);
        for id in del {
            match trash::delete(path_of(&self.es, id)) {
                Ok(()) => {
                    ok += 1;
                    freed += self.e(id).size;
                    self.remove(id);
                }
                Err(_) => failed += 1,
            }
        }
        if ok + failed > 0 {
            let fail = if failed > 0 { format!(", {failed} failed") } else { String::new() };
            msg.push(format!("Moved {ok} items ({}) to the Trash{fail}. Empty the Trash to free the space.", hs(freed)));
        }
        self.marks.retain(|&i, _| !self.es[i as usize].gone);
        while self.e(self.cwd).gone {
            self.cwd = self.e(self.cwd).parent;
        }
        self.msg = msg.join(" · ");
    }
}

fn main() -> std::io::Result<()> {
    let (mut root, mut min_mb, mut stale_days, mut one_fs) = (None, 1i64, 365i64, true);
    let (mut mode, mut rescan, mut use_cache, mut ui) = (scan::DupMode::Quick, false, true, true);
    let (mut table_out, mut html_out): (Option<PathBuf>, Option<PathBuf>) = (None, None);
    let mut args = std::env::args().skip(1);
    let bad = |msg: String| -> ! {
        eprintln!("{msg}\n{USAGE}");
        std::process::exit(2)
    };
    while let Some(a) = args.next() {
        let mut val = || args.next().unwrap_or_else(|| bad(format!("{a} needs a value")));
        match a.as_str() {
            "--min-dup-mb" => min_mb = val().parse().unwrap_or_else(|_| bad("--min-dup-mb needs a number".into())),
            "--stale-days" => stale_days = val().parse().unwrap_or_else(|_| bad("--stale-days needs a number".into())),
            "--dups" => {
                mode = match val().as_str() {
                    "quick" => scan::DupMode::Quick,
                    "full" => scan::DupMode::Full,
                    "off" => scan::DupMode::Off,
                    m => bad(format!("unknown --dups mode {m}")),
                }
            }
            "--export" => table_out = Some(PathBuf::from(val())),
            "--html" => html_out = Some(PathBuf::from(val())),
            "--rescan" => rescan = true,
            "--no-cache" => use_cache = false,
            "--no-ui" => ui = false,
            "--cross-fs" => one_fs = false,
            "-h" | "--help" => {
                println!("{USAGE}");
                return Ok(());
            }
            s if s.starts_with('-') => bad(format!("unknown option {s}")),
            _ => root = Some(PathBuf::from(a)),
        }
    }
    let root = root.or_else(|| std::env::var_os("HOME").map(PathBuf::from)).unwrap_or_else(|| ".".into()).canonicalize()?;

    let t0 = Instant::now();
    let cache_file = cache::path_for(&root).filter(|_| use_cache);
    let (old, mut sums) = match &cache_file {
        Some(f) if f.exists() => cache::load(f).unwrap_or_else(|e| {
            eprintln!("  ignoring unreadable cache {}: {e}", f.display());
            Default::default()
        }),
        _ => Default::default(),
    };
    let old = if rescan { vec![] } else { old };
    if !old.is_empty() {
        eprintln!("  loaded cache ({} entries, {} checksums) in {:.1?}", old.len(), sums.len(), t0.elapsed());
    }
    let (stop, stopped) = std::sync::mpsc::channel::<()>();
    let progress = std::thread::spawn(move || {
        while stopped.recv_timeout(Duration::from_millis(200)) == Err(std::sync::mpsc::RecvTimeoutError::Timeout) {
            let (s, r, h) = (scan::SCANNED.load(Relaxed), scan::REUSED.load(Relaxed), scan::HASHED.load(Relaxed));
            eprint!("\r  scanned {s} entries ({r} unchanged, from cache) · checksummed {h} files   ");
        }
    });
    let es = scan::scan(&root, one_fs, &old)?;
    drop(old);
    let t_scan = t0.elapsed();
    let dups = scan::find_dups(&es, (min_mb.max(0) as u64) << 20, mode, &mut sums);
    let t_total = t0.elapsed();
    drop(stop);
    progress.join().ok();
    eprintln!(
        "\r  {} entries ({} from cache) scanned in {:.1?}; {} duplicate groups ({} files checksummed) in {:.1?}      ",
        es.len(),
        scan::REUSED.load(Relaxed),
        t_scan,
        dups.len(),
        scan::HASHED.load(Relaxed),
        t_total - t_scan
    );
    if let Some(f) = &cache_file {
        if let Err(e) = cache::save(f, &es, &sums) {
            eprintln!("  could not save cache to {} ({e}); next run will rescan everything", f.display());
        }
    }

    let mut app = App::new(es, dups, stale_days);
    if let Some(out) = &table_out {
        let tsv = out.extension().is_some_and(|x| x.eq_ignore_ascii_case("tsv"));
        app.export_table(out, tsv)?;
        eprintln!("  wrote {}", out.display());
    }
    if let Some(out) = &html_out {
        app.export_html(out, stale_days)?;
        eprintln!("  wrote {} (open it in a browser)", out.display());
    }
    if !ui || table_out.is_some() || html_out.is_some() {
        let root = app.e(0);
        let waste: u64 = app.dups.iter().map(|g| app.e(g[0]).size * (g.len() as u64 - 1)).sum();
        eprintln!("  {} in {} files · duplicates waste {}", hs(root.size), root.files, hs(waste));
        return Ok(());
    }
    let mut term = ratatui::init();
    let res = (|| -> std::io::Result<()> {
        loop {
            term.draw(|f| app.draw(f))?;
            if let Event::Key(k) = event::read()? {
                if k.kind == KeyEventKind::Press && app.key(k.code) {
                    return Ok(());
                }
            }
        }
    })();
    ratatui::restore();
    res
}
