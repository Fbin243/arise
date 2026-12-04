use flate2::read::GzDecoder;
use std::fs;
use std::io::Cursor;
use std::path::{Component, Path};
use std::process::Command;
use tar::Archive;

fn relative(path: &Path, depth: usize) -> bool {
    let mut depth = depth;
    for part in path.components() {
        match part {
            Component::Normal(_) => depth += 1,
            Component::CurDir => {}
            Component::ParentDir if depth > 1 => depth -= 1,
            _ => return false,
        }
    }
    true
}

pub fn unpack(bytes: &[u8], stage: &Path) -> Result<(), String> {
    fs::create_dir(stage).map_err(|error| error.to_string())?;
    let mut archive = Archive::new(GzDecoder::new(Cursor::new(bytes)));
    let mut total = 0u64;
    for (index, entry) in archive
        .entries()
        .map_err(|error| error.to_string())?
        .enumerate()
    {
        let mut entry = entry.map_err(|error| error.to_string())?;
        let path = entry
            .path()
            .map_err(|error| error.to_string())?
            .into_owned();
        let first = path.components().find(|part| *part != Component::CurDir);
        let kind = entry.header().entry_type();
        total = total
            .checked_add(entry.size())
            .ok_or("archive size overflow")?;
        if first != Some(Component::Normal("Arise.app".as_ref()))
            || !relative(&path, 0)
            || index >= 100_000
            || total > 2_147_483_648
            || !(kind.is_file() || kind.is_dir() || kind.is_symlink())
        {
            return Err("unsafe application archive".into());
        }
        if kind.is_symlink() {
            let link = entry
                .link_name()
                .map_err(|error| error.to_string())?
                .ok_or("missing symlink target")?;
            let depth = path
                .components()
                .filter(|part| matches!(part, Component::Normal(_)))
                .count()
                .saturating_sub(1);
            if !relative(&link, depth) {
                return Err("application symlink escapes its bundle".into());
            }
        }
        if !entry.unpack_in(stage).map_err(|error| error.to_string())? {
            return Err("application archive escaped staging".into());
        }
    }
    let app = stage.join("Arise.app");
    for name in ["arise", "arise-desktop"] {
        let binary = app.join("Contents/MacOS").join(name);
        if !binary.is_file()
            || !fs::canonicalize(binary)
                .map_err(|error| error.to_string())?
                .starts_with(&app)
        {
            return Err("candidate is missing a contained executable".into());
        }
    }
    checked(
        Command::new("/usr/bin/codesign")
            .args(["--verify", "--deep", "--strict"])
            .arg(app),
    )
}

pub fn checked(command: &mut Command) -> Result<(), String> {
    let result = command.output().map_err(|error| error.to_string())?;
    if result.status.success() {
        Ok(())
    } else {
        Err("desktop filesystem or signature verification command failed".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn archive_paths_and_framework_links_cannot_escape_application() {
        assert!(relative(Path::new("Arise.app/Contents/MacOS/arise"), 0));
        assert!(relative(Path::new("../Versions/A"), 4));
        for path in ["/tmp/evil", "../evil", "Contents/../../../evil"] {
            assert!(!relative(Path::new(path), 1));
        }
        assert!(!relative(Path::new("../../evil"), 2));
    }

    #[test]
    fn extraction_rejects_outside_entries_and_escaping_links_before_signature_checks() {
        for (index, symlink) in [false, true].into_iter().enumerate() {
            let mut builder = tar::Builder::new(Vec::new());
            let mut header = tar::Header::new_gnu();
            header.set_mode(0o755);
            header.set_size(0);
            if symlink {
                header.set_entry_type(tar::EntryType::Symlink);
                assert!(header.set_link_name("../../../../escape").is_ok());
            }
            header.set_cksum();
            let path = if symlink {
                "Arise.app/Contents/escape"
            } else {
                "._Arise.app"
            };
            assert!(builder
                .append_data(&mut header, path, std::io::empty())
                .is_ok());
            let archive = builder.into_inner().unwrap_or_default();
            let mut encoder =
                flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
            assert!(std::io::Write::write_all(&mut encoder, &archive).is_ok());
            let bytes = encoder.finish().unwrap_or_default();
            let stage =
                std::env::temp_dir().join(format!("arise-archive-{}-{index}", std::process::id()));
            let error = unpack(&bytes, &stage).err().unwrap_or_default();
            assert!(error.contains("unsafe") || error.contains("escapes"));
            assert!(fs::read_dir(&stage).is_ok_and(|mut entries| entries.next().is_none()));
            assert!(fs::remove_dir(stage).is_ok());
        }
    }
}
