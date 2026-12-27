//! Small, in-memory previews of the main post only. Never request a remote image.
use crate::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use image::{codecs::jpeg::JpegEncoder, ImageReader, Limits};
use scraper::{Html, Selector};
use std::io::Cursor;

fn first_picture(entries: &[Entry]) -> Option<String> {
    let main = entries.iter().find(|p| p.number == 1)?;
    let doc = Html::parse_fragment(&main.html);
    let selector = Selector::parse("img.illustration[src]").ok()?;
    let mut pictures = doc.select(&selector);
    pictures.find_map(|node| {
        node.value()
            .attr("src")?
            .strip_prefix("images/")
            .map(str::to_owned)
    })
}

fn reduced(bytes: &[u8]) -> Result<Vec<u8>> {
    let mut reader = ImageReader::new(Cursor::new(bytes)).with_guessed_format()?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(12288);
    limits.max_image_height = Some(12288);
    limits.max_alloc = Some(80 << 20);
    reader.limits(limits);
    let picture = reader.decode()?;
    let small = if picture.width() > 540 || picture.height() > 540 {
        picture.thumbnail(540, 540)
    } else {
        picture
    };
    let mut jpeg = Vec::new();
    JpegEncoder::new_with_quality(&mut jpeg, 84).encode_image(&small.into_rgb8())?;
    Ok(jpeg)
}

pub(crate) fn thumbnail(root: &Path, id: &str) -> Result<Option<String>> {
    let capture = snapshot(root, id)?;
    ensure!(capture.summary.id == id, "清单不一致");
    let Some(name) = first_picture(&capture.entries) else {
        return Ok(None);
    };
    let (_, bytes) = copy::image_bytes(&folder(root, id)?, &name)?;
    Ok(Some(format!(
        "data:image/jpeg;base64,{}",
        STANDARD.encode(reduced(&bytes)?)
    )))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ignores_inline_icons_and_reply_photos() {
        let main = Entry {
            number: 1,
            html: r#"<img class="inline-image" src="images/emoji.png">"#.into(),
            ..Default::default()
        };
        let reply = Entry {
            number: 2,
            html: local_media::illustration("images/reply.jpg", ""),
            ..Default::default()
        };
        assert!(first_picture(&[main, reply]).is_none());
        let main = Entry {
            number: 1,
            html: local_media::illustration("images/one.jpg", "")
                + &local_media::illustration("images/two.png", ""),
            ..Default::default()
        };
        assert_eq!(first_picture(&[main]).as_deref(), Some("one.jpg"));
    }

    #[test]
    fn thumbnails_are_small_and_never_replace_the_original() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let root = temp.path();
        let input = root.join("test.png");
        image::RgbImage::new(1080, 720).save(&input)?;
        let s = import_local_image(
            root,
            &input,
            LocalImage {
                title: "本地测试".into(),
                text: "样例".into(),
                description: String::new(),
                tags: vec![],
                source_url: None,
            },
        )?;
        let data = thumbnail(root, &s.id)?.unwrap();
        let bytes = STANDARD.decode(data.strip_prefix("data:image/jpeg;base64,").unwrap())?;
        let img = image::load_from_memory(&bytes)?;
        assert_eq!((img.width(), img.height()), (540, 360));
        verify(root, &s.id)?;
        let name = first_picture(&snapshot(root, &s.id)?.entries).unwrap();
        fs::write(folder(root, &s.id)?.join("images").join(name), b"bad")?;
        assert!(thumbnail(root, &s.id).is_err());
        assert!(thumbnail(root, "../").is_err());
        Ok(())
    }
}
