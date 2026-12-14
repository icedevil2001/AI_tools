//! CSV / TSV export of every entry, and a self-contained HTML treemap you open in a browser.
use crate::scan::path_of;
use crate::{App, Tag};
use std::fmt::Write as _;
use std::fs::File;
use std::io::{self, BufWriter, Write};
use std::path::Path;

/// Unix seconds -> "YYYY-MM-DD" (UTC), empty if unknown.
pub fn ymd(t: i64) -> String {
    if t <= 0 {
        return String::new();
    }
    let z = t.div_euclid(86400) + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    format!("{:04}-{:02}-{:02}", yoe + era * 400 + (m <= 2) as i64, m, d)
}

fn tag_index(t: &Tag) -> u8 {
    match t {
        Tag::Dup(_) => 0,
        Tag::Orig(_) => 1,
        Tag::Cache => 2,
        Tag::Stale => 3,
        Tag::Active => 4,
        Tag::Plain => 5,
    }
}

impl App {
    /// Every entry, one row each. `tsv` picks tabs over commas.
    pub fn export_table(&self, out: &Path, tsv: bool) -> io::Result<()> {
        let mut w = BufWriter::with_capacity(1 << 20, File::create(out)?);
        let sep = if tsv { "\t" } else { "," };
        let cols = ["path", "type", "bytes_on_disk", "apparent_bytes", "files", "modified", "accessed", "created", "tag", "dup_group"];
        writeln!(w, "{}", cols.join(sep))?;
        for (i, e) in self.es.iter().enumerate() {
            let id = i as u32;
            let p = path_of(&self.es, id).display().to_string();
            let p = if tsv { p.replace(['\t', '\n', '\r'], " ") } else { format!("\"{}\"", p.replace('"', "\"\"")) };
            let kind = if e.is_dir { "dir" } else if e.is_file { "file" } else { "other" };
            let tag = Self::tag_style(&self.tag(id)).0;
            let group = self.dup_of.get(&id).map_or(String::new(), |g| (g + 1).to_string());
            let fields = [p, kind.into(), e.size.to_string(), e.len.to_string(), e.files.to_string(), ymd(e.mtime), ymd(e.atime), ymd(e.btime), tag.into(), group];
            writeln!(w, "{}", fields.join(sep))?;
        }
        w.flush()
    }

    /// Treemap of the biggest items. Anything under 1/20000 of the total is folded into "(N smaller items)"
    /// so a whole-disk report stays a few MB; the CSV has everything.
    pub fn export_html(&self, out: &Path, stale_days: i64) -> io::Result<()> {
        let min = (self.es[0].size / 20_000).max(1);
        let mut tree = String::new();
        self.node_json(0, min, &mut tree);
        let data = format!(r#"{{"now":{},"stale":{},"min":{},"tree":{}}}"#, self.now, stale_days, min, tree);
        let html = include_str!("report.html").replace("__DATA__", &data);
        std::fs::write(out, html)
    }

    // [name, size, mtime, atime, btime, tag, children?]
    fn node_json(&self, id: u32, min: u64, out: &mut String) {
        let e = self.e(id);
        out.push('[');
        json_str(&e.name, out);
        let _ = write!(out, ",{},{},{},{},{}", e.size, e.mtime, e.atime, e.btime, tag_index(&self.tag(id)));
        if e.is_dir {
            out.push_str(",[");
            let (mut first, mut rest_n, mut rest_size) = (true, 0u64, 0u64);
            for &k in &e.children {
                let c = self.e(k);
                if c.gone {
                    continue;
                }
                if c.size >= min {
                    if !first {
                        out.push(',');
                    }
                    first = false;
                    self.node_json(k, min, out);
                } else {
                    rest_n += 1;
                    rest_size += c.size;
                }
            }
            if rest_n > 0 {
                let _ = write!(out, r#"{}["({rest_n} smaller items)",{rest_size},0,0,0,6]"#, if first { "" } else { "," });
            }
            out.push(']');
        }
        out.push(']');
    }
}

/// JSON string that is also safe inside a <script> tag.
fn json_str(s: &str, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '<' => out.push_str("\\u003c"),
            c if (c as u32) < 0x20 || c == '\u{2028}' || c == '\u{2029}' => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

#[cfg(test)]
mod tests {
    #[test]
    fn dates_and_json() {
        assert_eq!(super::ymd(1_000_000_000), "2001-09-09");
        assert_eq!(super::ymd(951_782_400), "2000-02-29");
        let mut s = String::new();
        super::json_str("a\"b</script>\n", &mut s);
        assert_eq!(s, r#""a\"b\u003c/script>\u000a""#);
    }
}
