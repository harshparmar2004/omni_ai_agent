import sys
import os
import re
import json
import shutil
import zipfile
import asyncio
import subprocess

if sys.stdout and hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')
if sys.stderr and hasattr(sys.stderr, 'reconfigure'):
    sys.stderr.reconfigure(encoding='utf-8')

def extract_shortcode(url):
    m = re.search(r'instagram\.com/(?:[A-Za-z0-9_.-]+/)?(?:p|reel|tv)/([A-Za-z0-9_-]+)', url)
    return m.group(1) if m else "media"

def find_post_by_shortcode(obj, code):
    """Recursively search for the exact media node corresponding to target shortcode."""
    if isinstance(obj, dict):
        if obj.get("code") == code or obj.get("shortcode") == code:
            if "if_not_gated_logged_out" in obj or "carousel_media" in obj or "image_versions2" in obj or "video_versions" in obj or "video_url" in obj or "display_url" in obj:
                return obj
        for k, v in obj.items():
            res = find_post_by_shortcode(v, code)
            if res:
                return res
    elif isinstance(obj, list):
        for item in obj:
            res = find_post_by_shortcode(item, code)
            if res:
                return res
    return None

def get_best_image_url(image_versions2):
    """Pick candidate 0 (master uncropped high-resolution photo)."""
    if not isinstance(image_versions2, dict):
        return None
    candidates = image_versions2.get("candidates", [])
    if not candidates:
        return None
    # Candidate 0 is the uncropped highest resolution file in Instagram's candidate list
    return candidates[0].get("url")

async def download_scoped_instagram_media(url, output_dir, shortcode, subdir_name=None):
    folder_name = subdir_name or shortcode
    carousel_dir = os.path.join(output_dir, "carousels", folder_name)
    # Clean up previous download artifacts for this shortcode to avoid stale file pollution
    if os.path.exists(carousel_dir):
        shutil.rmtree(carousel_dir, ignore_errors=True)
    os.makedirs(carousel_dir, exist_ok=True)

    try:
        from playwright.async_api import async_playwright
    except ImportError:
        print("[Downloader] ⚡ Playwright package missing, installing on-demand...", file=sys.stderr)
        subprocess.run([sys.executable, "-m", "pip", "install", "--quiet", "--prefer-binary", "playwright"], check=False)
        try:
            from playwright.async_api import async_playwright
        except ImportError as e:
            return {"success": False, "error": f"Playwright library not available: {e}"}

    async with async_playwright() as p:
        try:
            browser = await p.chromium.launch(
                headless=True,
                args=[
                    "--no-sandbox",
                    "--disable-setuid-sandbox",
                    "--disable-dev-shm-usage",
                    "--disable-blink-features=AutomationControlled"
                ]
            )
        except Exception as launch_err:
            err_str = str(launch_err).lower()
            if "playwright install" in err_str or "executable doesn't exist" in err_str or "not found" in err_str:
                print("[Downloader] ⚡ On-demand Playwright Chromium installation triggered...", file=sys.stderr)
                subprocess.run([sys.executable, "-m", "playwright", "install", "chromium"], check=False)
                browser = await p.chromium.launch(
                    headless=True,
                    args=[
                        "--no-sandbox",
                        "--disable-setuid-sandbox",
                        "--disable-dev-shm-usage",
                        "--disable-blink-features=AutomationControlled"
                    ]
                )
            else:
                raise launch_err
        context = await browser.new_context(
            user_agent=(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/128.0.0.0 Safari/537.36"
            ),
            viewport={"width": 1280, "height": 900}
        )
        cookies = [
            {"name": "ig_nrcb", "value": "1", "domain": ".instagram.com", "path": "/"},
            {"name": "ig_did", "value": "F8354A92-C9FD-4A73-A33D-8A0091FF31B3", "domain": ".instagram.com", "path": "/"}
        ]
        scout_session = os.environ.get('INSTAGRAM_SESSION_ID') or os.environ.get('IG_SESSION_ID') or os.environ.get('SCOUT_SESSION_ID') or os.environ.get('INSTAGRAM_SESSIONID')
        if scout_session:
            clean_session = scout_session.strip().strip('"').strip("'")
            cookies.append({"name": "sessionid", "value": clean_session, "domain": ".instagram.com", "path": "/"})
            print(f"[Downloader] 🔑 Authenticated scout session cookie injected", file=sys.stderr)
        await context.add_cookies(cookies)
        page = await context.new_page()

        print(f"[Downloader] Navigating to Instagram post {shortcode}...", file=sys.stderr)
        await page.goto(url, wait_until="domcontentloaded", timeout=45000)
        await page.wait_for_timeout(2000)

        # Attempt to dismiss cookie consent dialogs if present
        try:
            for btn_txt in ["Allow all cookies", "Accept", "Only allow essential cookies", "Decline optional cookies"]:
                b = page.locator(f"button:has-text('{btn_txt}')").first
                if await b.is_visible(timeout=1000):
                    await b.click()
                    await page.wait_for_timeout(800)
                    break
        except Exception:
            pass

        # ── Check for Instagram Access / Age Restrictions ──
        try:
            body_text = await page.evaluate("() => document.body ? document.body.innerText : ''")
            if "People under 18 can't see this content" in body_text or "limits on who can see" in body_text:
                print(f"[Downloader] ⚠️ Post {shortcode} is age-restricted (18+).", file=sys.stderr)
                await browser.close()
                return {
                    "success": False,
                    "error": "This Instagram Reel is age-restricted (18+) by the creator ('People under 18 can't see this content'). Instagram requires a logged-in adult account to view it."
                }
            if "This account is private" in body_text or "Follow to see their photos and videos" in body_text:
                print(f"[Downloader] ⚠️ Post {shortcode} is from a private account.", file=sys.stderr)
                await browser.close()
                return {
                    "success": False,
                    "error": "This Instagram account is private. OmniStudio can only download and repost public reels."
                }
            if "Sorry, this page isn't available" in body_text or "link you followed may be broken" in body_text:
                print(f"[Downloader] ⚠️ Post {shortcode} does not exist.", file=sys.stderr)
                await browser.close()
                return {
                    "success": False,
                    "error": "This Instagram post does not exist or has been removed."
                }
        except Exception as check_err:
            print(f"[Downloader] Access check notice: {check_err}", file=sys.stderr)

        # ── 1. STRATEGY A: Direct Server State Extraction (Ground Truth) ────────
        scripts_data = await page.evaluate('''() => {
            const list = [];
            for (const s of document.querySelectorAll('script')) {
                const txt = s.innerText || s.textContent || '';
                if (txt.includes('Polaris') || txt.includes('carousel_media') || txt.includes('shortcode') || txt.includes('xdt_api')) {
                    list.push(txt);
                }
            }
            return list;
        }''')

        target_post = None
        for txt in scripts_data:
            try:
                parsed = json.loads(txt)
                found = find_post_by_shortcode(parsed, shortcode)
                if found:
                    target_post = found
                    break
            except Exception:
                continue

        slides = []
        caption = ""
        owner = "instagram"
        likes = "0"
        comments = "0"

        if target_post:
            print(f"[Downloader] Successfully extracted ground-truth node for {shortcode}!", file=sys.stderr)
            media_info = target_post.get("if_not_gated_logged_out") or target_post
            
            # Author & Caption
            user_dict = media_info.get("user") or {}
            owner = user_dict.get("username") or "instagram"
            caption_dict = media_info.get("caption") or {}
            caption = caption_dict.get("text") if isinstance(caption_dict, dict) else ""
            likes = str(media_info.get("like_count", "0"))
            comments = str(media_info.get("comment_count", "0"))

            carousel_items = media_info.get("carousel_media")
            video_versions = media_info.get("video_versions")
            vid_url = None
            if video_versions and isinstance(video_versions, list) and len(video_versions) > 0:
                vid_url = video_versions[0].get("url")
            elif media_info.get("video_url"):
                vid_url = media_info.get("video_url")

            if carousel_items and isinstance(carousel_items, list):
                # ── MIXED PHOTO + VIDEO CAROUSEL ──────────────────────────────
                total_slides = len(carousel_items)
                print(f"[Downloader] Detected Carousel with EXACTLY {total_slides} slides.", file=sys.stderr)

                for idx, item in enumerate(carousel_items):
                    slide_num = idx + 1
                    item_vid_versions = item.get("video_versions")
                    item_vid_url = None
                    if item_vid_versions and isinstance(item_vid_versions, list) and len(item_vid_versions) > 0:
                        item_vid_url = item_vid_versions[0].get("url")
                    elif item.get("video_url"):
                        item_vid_url = item.get("video_url")

                    is_vid_slide = bool(item_vid_url or item.get("media_type") == 2 or item.get("is_video"))

                    # 1. Always preserve VIDEO slides as real .mp4 files (never downgrade to static .jpg!)
                    if is_vid_slide and item_vid_url:
                        try:
                            vresp = await context.request.get(item_vid_url, timeout=40000)
                            if vresp.status == 200:
                                vbody = await vresp.body()
                                if len(vbody) > 1000:
                                    filename = f"slide_{slide_num}.mp4"
                                    filepath = os.path.join(carousel_dir, filename)
                                    with open(filepath, "wb") as f:
                                        f.write(vbody)
                                    rel_path = f"/generated/downloads/carousels/{shortcode}/{filename}"
                                    slides.append({
                                        "slide_number": slide_num,
                                        "filename": filename,
                                        "local_path": filepath,
                                        "relative_url": rel_path,
                                        "is_video": True,
                                        "size_bytes": len(vbody),
                                        "size_kb": round(len(vbody) / 1024, 1)
                                    })
                                    print(f"[Downloader] ✓ Saved Video Slide {slide_num}/{total_slides} ({len(vbody)//1024} KB)", file=sys.stderr)
                                    continue
                        except Exception as verr:
                            print(f"[Downloader] Video slide {slide_num} download notice: {verr}", file=sys.stderr)

                    # 2. Photo slide (or fallback thumbnail if video stream unavailable)
                    iv2 = item.get("image_versions2", {})
                    img_url = get_best_image_url(iv2) or item.get("display_url")
                    if not img_url:
                        continue

                    try:
                        resp = await context.request.get(img_url, timeout=20000)
                        if resp.status == 200:
                            body = await resp.body()
                            filename = f"slide_{slide_num}.jpg"
                            filepath = os.path.join(carousel_dir, filename)
                            with open(filepath, "wb") as f:
                                f.write(body)

                            rel_path = f"/generated/downloads/carousels/{shortcode}/{filename}"
                            slides.append({
                                "slide_number": slide_num,
                                "filename": filename,
                                "local_path": filepath,
                                "relative_url": rel_path,
                                "is_video": False,
                                "size_bytes": len(body),
                                "size_kb": round(len(body) / 1024, 1)
                            })
                            print(f"[Downloader] ✓ Saved Photo Slide {slide_num}/{total_slides} ({len(body)//1024} KB)", file=sys.stderr)
                    except Exception as err:
                        print(f"[Downloader] Failed to download slide {slide_num}: {err}", file=sys.stderr)
            elif vid_url:
                # ── VIDEO REEL POST ───────────────────────────────────────────
                print(f"[Downloader] Detected Video Reel Post.", file=sys.stderr)
                try:
                    resp = await context.request.get(vid_url, timeout=40000)
                    if resp.status == 200:
                        body = await resp.body()
                        filename = f"reel_{shortcode}.mp4"
                        filepath = os.path.join(output_dir, filename)
                        with open(filepath, "wb") as f:
                            f.write(body)
                        rel_path = f"/generated/downloads/{filename}"
                        print(f"[Downloader] ✓ Saved Reel Video ({len(body)//1024} KB)", file=sys.stderr)
                        await browser.close()
                        return {
                            "success": True,
                            "type": "reel",
                            "id": shortcode,
                            "title": caption[:80] if caption else f"Instagram Reel {shortcode}",
                            "caption": caption,
                            "uploader": owner,
                            "owner": owner,
                            "duration": media_info.get("video_duration", 0),
                            "local_file": filename,
                            "relative_url": rel_path,
                            "is_video": True,
                            "is_carousel": False,
                            "slides_count": 0,
                            "slides": []
                        }
                except Exception as err:
                    print(f"[Downloader] Failed to download video stream: {err}", file=sys.stderr)
            else:
                # ── SINGLE PHOTO POST ─────────────────────────────────────────
                print(f"[Downloader] Detected Single Photo Post.", file=sys.stderr)
                iv2 = media_info.get("image_versions2", {})
                img_url = get_best_image_url(iv2)
                if img_url:
                    try:
                        resp = await context.request.get(img_url, timeout=20000)
                        if resp.status == 200:
                            body = await resp.body()
                            filename = f"slide_1.jpg"
                            filepath = os.path.join(carousel_dir, filename)
                            with open(filepath, "wb") as f:
                                f.write(body)

                            rel_path = f"/generated/downloads/carousels/{shortcode}/{filename}"
                            slides.append({
                                "slide_number": 1,
                                "filename": filename,
                                "local_path": filepath,
                                "relative_url": rel_path,
                                "size_bytes": len(body),
                                "size_kb": round(len(body) / 1024, 1)
                            })
                            print(f"[Downloader] ✓ Saved Single Photo ({len(body)//1024} KB)", file=sys.stderr)
                    except Exception as err:
                        print(f"[Downloader] Failed to download single photo: {err}", file=sys.stderr)

        # ── 2. STRATEGY B: Scoped Viewport Fallback (if script parsing missed) ──
        if not slides:
            print(f"[Downloader] Falling back to scoped DOM extraction...", file=sys.stderr)
            curr_video_src = await page.evaluate('''() => {
                const v = document.querySelector('video');
                return v ? (v.src || v.querySelector('source')?.src) : null;
            }''')
            if not curr_video_src or curr_video_src.startswith('blob:'):
                curr_video_src = await page.evaluate('''() => {
                    const m = document.querySelector('meta[property="og:video"], meta[property="og:video:secure_url"]');
                    return m ? m.content : null;
                }''')
            if not caption:
                caption = await page.evaluate('''() => {
                    const m = document.querySelector('meta[property="og:title"], meta[property="og:description"]');
                    return m ? m.content : '';
                }''') or ""
            if curr_video_src and not curr_video_src.startswith('blob:'):
                try:
                    resp = await context.request.get(curr_video_src, timeout=30000)
                    if resp.status == 200:
                        body = await resp.body()
                        filename = f"reel_{shortcode}.mp4"
                        filepath = os.path.join(output_dir, filename)
                        with open(filepath, "wb") as f:
                            f.write(body)
                        rel_path = f"/generated/downloads/{filename}"
                        await browser.close()
                        return {
                            "success": True,
                            "type": "reel",
                            "id": shortcode,
                            "title": caption[:80] if caption else f"Instagram Reel {shortcode}",
                            "caption": caption,
                            "uploader": owner,
                            "owner": owner,
                            "duration": 0,
                            "local_file": filename,
                            "relative_url": rel_path,
                            "is_video": True,
                            "is_carousel": False,
                            "slides_count": 0,
                            "slides": []
                        }
                except Exception as ve:
                    print(f"[Downloader] Scoped video download error: {ve}", file=sys.stderr)
            # Find the primary post container only
            dot_count = await page.evaluate('''() => {
                const dots = document.querySelectorAll('div._acnb ul li, nav li, ul[class*="indicator"] li');
                return dots.length > 1 ? dots.length : 1;
            }''')
            
            # Scoped slide traversal (checks for <video> slide BEFORE <img> so video slides stay .mp4!)
            for i in range(dot_count):
                curr_vid = await page.evaluate('''() => {
                    const article = document.querySelector('article') || document.querySelector('main');
                    if (!article) return null;
                    const v = article.querySelector('video');
                    if (!v) return null;
                    const s = v.src || v.querySelector('source')?.src || '';
                    return (s && !s.startsWith('blob:')) ? s : null;
                }''')
                saved_vid = False
                if curr_vid:
                    try:
                        vresp = await context.request.get(curr_vid, timeout=30000)
                        if vresp.status == 200:
                            vbody = await vresp.body()
                            if len(vbody) > 1000:
                                filename = f"slide_{i+1}.mp4"
                                filepath = os.path.join(carousel_dir, filename)
                                with open(filepath, "wb") as f:
                                    f.write(vbody)
                                slides.append({
                                    "slide_number": i+1,
                                    "filename": filename,
                                    "local_path": filepath,
                                    "relative_url": f"/generated/downloads/carousels/{shortcode}/{filename}",
                                    "is_video": True,
                                    "size_bytes": len(vbody),
                                    "size_kb": round(len(vbody) / 1024, 1)
                                })
                                saved_vid = True
                    except Exception:
                        pass

                if not saved_vid:
                    curr_src = await page.evaluate('''() => {
                        const article = document.querySelector('article') || document.querySelector('main');
                        if (!article) return null;
                        const imgs = [...article.querySelectorAll('img')].filter(img => {
                            const s = img.src || '';
                            return s.includes('cdninstagram') && !s.includes('150x150') && !s.includes('s32x32');
                        });
                        return imgs.length > 0 ? imgs[0].src : null;
                    }''')
                    if curr_src:
                        resp = await context.request.get(curr_src, timeout=15000)
                        if resp.status == 200:
                            body = await resp.body()
                            filename = f"slide_{i+1}.jpg"
                            filepath = os.path.join(carousel_dir, filename)
                            with open(filepath, "wb") as f:
                                f.write(body)
                            slides.append({
                                "slide_number": i+1,
                                "filename": filename,
                                "local_path": filepath,
                                "relative_url": f"/generated/downloads/carousels/{shortcode}/{filename}",
                                "is_video": False,
                                "size_bytes": len(body),
                                "size_kb": round(len(body) / 1024, 1)
                            })
                # Advance slide
                await page.evaluate('''() => {
                    const btn = document.querySelector('button[aria-label="Next"]');
                    if (btn) btn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                }''')
                await page.wait_for_timeout(800)

        await browser.close()

        # ── 3. Package ZIP Archive if Multi-Slide ──────────────────────────────
        zip_rel = None
        if len(slides) > 1:
            zip_filename = f"carousel_{shortcode}_all_slides.zip"
            zip_filepath = os.path.join(carousel_dir, zip_filename)
            with zipfile.ZipFile(zip_filepath, 'w', zipfile.ZIP_DEFLATED) as zipf:
                for s in slides:
                    zipf.write(s["local_path"], arcname=s["filename"])
            zip_rel = f"/generated/downloads/carousels/{shortcode}/{zip_filename}"

        total = len(slides)
        return {
            "success": total > 0,
            "type": "carousel" if total > 1 else "image",
            "id": shortcode,
            "title": caption[:80] if caption else f"Instagram Post {shortcode}",
            "caption": caption,
            "uploader": owner,
            "owner": owner,
            "duration": 0,
            "likes": likes,
            "comments": comments,
            "slides_count": total,
            "slides": slides,
            "zip_relative_url": zip_rel,
            "relative_url": slides[0]["relative_url"] if slides else None,
            "is_carousel": total > 1,
            "is_video": False
        }

def backfill_missing_carousel_videos(shortcode, carousel_dir, slides, missing_video_slides, clean_session=None):
    """
    When Instagram's guest embed omits `video_url` on one or more `is_video=True` carousel slides
    (e.g. Slide 2 or Slide 3 in a mixed photo+video carousel), recover the real .mp4 streams via
    yt-dlp playlist extraction (and Playwright video_versions fallback if needed) so video slides
    are NEVER silently downgraded to static .jpg thumbnails!
    """
    if not missing_video_slides:
        return slides

    post_url = f"https://www.instagram.com/p/{shortcode}/"
    remaining = {m["slide_number"]: m for m in missing_video_slides}
    print(f"[Downloader] 🎬 Recovering {len(remaining)} missing carousel video slide(s): {sorted(remaining.keys())}...", file=sys.stderr)

    # Strategy 1: yt-dlp --yes-playlist JSON dump (fast, works natively on Ubuntu GitHub Actions)
    try:
        cmd = [
            sys.executable, "-m", "yt_dlp",
            "--yes-playlist",
            "--dump-single-json",
            "--no-warnings",
            "--skip-download"
        ]
        if clean_session:
            cmd.extend(["--add-header", f"Cookie: sessionid={clean_session}"])
        cmd.append(post_url)
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=40)
        if res.returncode == 0 and res.stdout.strip():
            info = json.loads(res.stdout.strip().splitlines()[-1])
            entries = info.get("entries") or ([info] if info.get("url") else [])

            # Build lookup by child id/shortcode AND by 1-based video index
            entry_by_id = {}
            for e in entries:
                if not isinstance(e, dict):
                    continue
                eid = str(e.get("id") or "")
                if eid:
                    entry_by_id[eid] = e

            import requests
            for slide_num in list(remaining.keys()):
                meta = remaining[slide_num]
                child_id = str(meta.get("id") or "")
                child_sc = str(meta.get("shortcode") or "")
                video_ord = meta.get("video_ordinal", 0)

                matched_entry = (
                    entry_by_id.get(child_id)
                    or entry_by_id.get(child_sc)
                    or (entries[video_ord] if 0 <= video_ord < len(entries) else None)
                )
                if not matched_entry:
                    continue

                # Pick best direct mp4 URL or invoke yt-dlp for that exact playlist item
                vid_u = matched_entry.get("url")
                if not vid_u or ".m3u8" in str(vid_u):
                    fmts = matched_entry.get("formats") or []
                    mp4s = [f for f in fmts if f.get("ext") == "mp4" and f.get("vcodec") != "none" and f.get("acodec") != "none" and f.get("url")]
                    if mp4s:
                        vid_u = mp4s[-1].get("url")

                fn = f"slide_{slide_num}.mp4"
                fp = os.path.join(carousel_dir, fn)
                downloaded = False

                if vid_u and str(vid_u).startswith("http") and ".m3u8" not in str(vid_u):
                    try:
                        vr = requests.get(vid_u, headers={"User-Agent": "Mozilla/5.0"}, stream=True, timeout=35)
                        if vr.status_code == 200:
                            with open(fp, "wb") as f:
                                for ch in vr.iter_content(chunk_size=65536):
                                    if ch:
                                        f.write(ch)
                            if os.path.exists(fp) and os.path.getsize(fp) > 2000:
                                downloaded = True
                    except Exception:
                        pass

                if not downloaded and matched_entry.get("playlist_index"):
                    pl_idx = str(matched_entry["playlist_index"])
                    dl_cmd = [
                        sys.executable, "-m", "yt_dlp",
                        "--yes-playlist", "--playlist-items", pl_idx,
                        "-f", "bv*+ba/b", "--merge-output-format", "mp4",
                        "-o", fp, post_url
                    ]
                    if clean_session:
                        dl_cmd.extend(["--add-header", f"Cookie: sessionid={clean_session}"])
                    dl_res = subprocess.run(dl_cmd, capture_output=True, text=True, timeout=45)
                    if dl_res.returncode == 0 and os.path.exists(fp) and os.path.getsize(fp) > 2000:
                        downloaded = True

                if downloaded:
                    # Upgrade slide entry from static .jpg thumbnail -> real .mp4 video!
                    for s in slides:
                        if s.get("slide_number") == slide_num:
                            old_jpg = s.get("local_path")
                            if old_jpg and old_jpg.endswith(".jpg") and os.path.exists(old_jpg):
                                try:
                                    os.remove(old_jpg)
                                except Exception:
                                    pass
                            s["filename"] = fn
                            s["local_path"] = fp
                            s["relative_url"] = f"/generated/downloads/carousels/{shortcode}/{fn}"
                            s["is_video"] = True
                            s["size_bytes"] = os.path.getsize(fp)
                            break
                    del remaining[slide_num]
                    print(f"[Downloader] ✅ Recovered real Video Slide {slide_num} via yt-dlp ({os.path.getsize(fp)//1024} KB)", file=sys.stderr)
    except Exception as yt_bf_err:
        print(f"[Downloader] yt-dlp video backfill notice: {yt_bf_err}", file=sys.stderr)

    # Strategy 2: If any video slides are STILL missing, pull their video_versions via Playwright
    if remaining:
        try:
            pw_dir = os.path.join(os.path.dirname(carousel_dir), f"{shortcode}_pw_tmp")
            pw_res = asyncio.run(download_scoped_instagram_media(post_url, os.path.dirname(os.path.dirname(carousel_dir)), shortcode, subdir_name=f"{shortcode}_pw_tmp"))
            if pw_res and pw_res.get("success") and pw_res.get("slides"):
                pw_by_num = {s.get("slide_number"): s for s in pw_res["slides"]}
                for slide_num in list(remaining.keys()):
                    ps = pw_by_num.get(slide_num)
                    if ps and ps.get("is_video") and ps.get("local_path") and os.path.exists(ps["local_path"]):
                        fn = f"slide_{slide_num}.mp4"
                        fp = os.path.join(carousel_dir, fn)
                        shutil.copy2(ps["local_path"], fp)
                        for s in slides:
                            if s.get("slide_number") == slide_num:
                                old_jpg = s.get("local_path")
                                if old_jpg and old_jpg.endswith(".jpg") and os.path.exists(old_jpg):
                                    try:
                                        os.remove(old_jpg)
                                    except Exception:
                                        pass
                                s["filename"] = fn
                                s["local_path"] = fp
                                s["relative_url"] = f"/generated/downloads/carousels/{shortcode}/{fn}"
                                s["is_video"] = True
                                s["size_bytes"] = os.path.getsize(fp)
                                break
                        del remaining[slide_num]
                        print(f"[Downloader] ✅ Recovered real Video Slide {slide_num} via Playwright ({os.path.getsize(fp)//1024} KB)", file=sys.stderr)
            if os.path.exists(pw_dir):
                shutil.rmtree(pw_dir, ignore_errors=True)
        except Exception as pw_bf_err:
            print(f"[Downloader] Playwright video backfill notice: {pw_bf_err}", file=sys.stderr)

    return slides


def download_via_embed(shortcode, output_dir):
    """Ultra-fast direct stream extraction via Instagram embed (sub-second, bypasses login walls)."""
    try:
        import requests
        embed_url = f"https://www.instagram.com/p/{shortcode}/embed/captioned/"
        headers = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        }
        # Try anonymous embed FIRST so an expired/flagged INSTAGRAM_SESSION_ID never poisons public posts/reels!
        r = requests.get(embed_url, headers=headers, timeout=12)
        if r.status_code != 200 or ('"contextJSON":' not in r.text and 'video_url' not in r.text and 'EmbedMedia' not in r.text):
            scout_session = os.environ.get('INSTAGRAM_SESSION_ID') or os.environ.get('IG_SESSION_ID') or os.environ.get('SCOUT_SESSION_ID') or os.environ.get('INSTAGRAM_SESSIONID')
            if scout_session:
                clean_cookie = scout_session.strip().strip('"').strip("'")
                auth_headers = dict(headers)
                auth_headers["Cookie"] = f"sessionid={clean_cookie}"
                r_auth = requests.get(embed_url, headers=auth_headers, timeout=12)
                if r_auth.status_code == 200:
                    r = r_auth
        if r.status_code == 200:
            html = r.text

            # 1A. Parse structured contextJSON first — cleanly handles Carousels (GraphSidecar, including mixed photo+video!),
            # Single Photos (GraphImage), and Single Reels (GraphVideo) without misclassifying a mixed carousel as a 1-video Reel!
            try:
                pos = html.find('"contextJSON":')
                if pos != -1:
                    start = html.find('"', pos + len('"contextJSON":'))
                    if start != -1:
                        dec = json.JSONDecoder()
                        raw_ctx, _ = dec.raw_decode(html, start)
                        ctx = json.loads(raw_ctx)
                        media = (ctx.get("gql_data") or {}).get("shortcode_media") or {}
                        typename = media.get("__typename") or ""
                        owner = (media.get("owner") or {}).get("username") or "instagram"
                        cap_edges = ((media.get("edge_media_to_caption") or {}).get("edges") or [])
                        caption = (cap_edges[0].get("node", {}).get("text") if cap_edges else "") or ""

                        if typename == "GraphSidecar":
                            edges = ((media.get("edge_sidecar_to_children") or {}).get("edges") or [])
                            if len(edges) > 0:
                                carousel_dir = os.path.join(output_dir, "carousels", shortcode)
                                if os.path.exists(carousel_dir):
                                    shutil.rmtree(carousel_dir, ignore_errors=True)
                                os.makedirs(carousel_dir, exist_ok=True)

                                slides = []
                                missing_video_slides = []
                                video_ordinal = 0
                                for idx, edge in enumerate(edges):
                                    node = edge.get("node") or {}
                                    slide_num = idx + 1
                                    is_vid = bool(node.get("is_video"))
                                    vid_versions = node.get("video_versions")
                                    vid_u = node.get("video_url") or (
                                        vid_versions[0].get("url")
                                        if isinstance(vid_versions, list) and len(vid_versions) > 0 and isinstance(vid_versions[0], dict)
                                        else None
                                    )
                                    disp_u = node.get("display_url")

                                    if is_vid and vid_u:
                                        try:
                                            vr = requests.get(vid_u, headers={"User-Agent": "Mozilla/5.0"}, stream=True, timeout=35)
                                            if vr.status_code == 200:
                                                fn = f"slide_{slide_num}.mp4"
                                                fp = os.path.join(carousel_dir, fn)
                                                with open(fp, "wb") as f:
                                                    for ch in vr.iter_content(chunk_size=65536):
                                                        if ch:
                                                            f.write(ch)
                                                if os.path.exists(fp) and os.path.getsize(fp) > 1000:
                                                    slides.append({
                                                        "slide_number": slide_num,
                                                        "filename": fn,
                                                        "local_path": fp,
                                                        "relative_url": f"/generated/downloads/carousels/{shortcode}/{fn}",
                                                        "is_video": True,
                                                        "size_bytes": os.path.getsize(fp)
                                                    })
                                                    video_ordinal += 1
                                                    continue
                                        except Exception as v_err:
                                            print(f"[Downloader] Embed carousel video slide {slide_num} notice: {v_err}", file=sys.stderr)

                                    if is_vid:
                                        # Record missing video slide so backfill_missing_carousel_videos recovers the real .mp4!
                                        missing_video_slides.append({
                                            "slide_number": slide_num,
                                            "id": node.get("id"),
                                            "shortcode": node.get("shortcode"),
                                            "video_ordinal": video_ordinal
                                        })
                                        video_ordinal += 1

                                    if disp_u:
                                        try:
                                            ir = requests.get(disp_u, headers={"User-Agent": "Mozilla/5.0"}, timeout=20)
                                            if ir.status_code == 200 and len(ir.content) > 500:
                                                fn = f"slide_{slide_num}.jpg"
                                                fp = os.path.join(carousel_dir, fn)
                                                with open(fp, "wb") as f:
                                                    f.write(ir.content)
                                                slides.append({
                                                    "slide_number": slide_num,
                                                    "filename": fn,
                                                    "local_path": fp,
                                                    "relative_url": f"/generated/downloads/carousels/{shortcode}/{fn}",
                                                    "is_video": False,
                                                    "size_bytes": len(ir.content)
                                                })
                                        except Exception as i_err:
                                            print(f"[Downloader] Embed carousel image slide {slide_num} notice: {i_err}", file=sys.stderr)

                                # Recover any is_video=True slide whose video_url was omitted by guest embed!
                                if missing_video_slides:
                                    clean_sess = scout_session.strip().strip('"').strip("'") if scout_session else None
                                    slides = backfill_missing_carousel_videos(shortcode, carousel_dir, slides, missing_video_slides, clean_sess)

                                if len(slides) > 0:
                                    vid_cnt = sum(1 for s in slides if s.get("is_video"))
                                    print(f"[Downloader] ✓ Extracted {len(slides)}-slide Carousel ({vid_cnt} video, {len(slides)-vid_cnt} photo) from @{owner}", file=sys.stderr)
                                    return {
                                        "success": True,
                                        "type": "carousel" if len(slides) > 1 else ("reel" if slides[0].get("is_video") else "image"),
                                        "id": shortcode,
                                        "title": caption[:80] if caption else f"Instagram Carousel {shortcode}",
                                        "caption": caption,
                                        "uploader": owner,
                                        "owner": owner,
                                        "duration": 0,
                                        "local_file": slides[0]["filename"],
                                        "relative_url": slides[0]["relative_url"],
                                        "is_video": False if len(slides) > 1 else bool(slides[0].get("is_video")),
                                        "is_carousel": len(slides) > 1,
                                        "slides_count": len(slides),
                                        "slides": slides
                                    }
            except Exception as ctx_err:
                print(f"[Downloader embed contextJSON notice: {ctx_err}]", file=sys.stderr)

            # Never hijack a GraphSidecar carousel as a 1-video Reel via regex!
            if "GraphSidecar" in html or "edge_sidecar_to_children" in html:
                return {"success": False, "_is_carousel_hint": True}

            # 1B. Single Video Reel fast-path in embed payload
            m = re.search(r'video_url[\\"]+:[\\"]+(https:.*?\.(?:mp4|webm)[^"\'\s]*?)(?=[\\"]{1,4}[,}])', html)
            if m:
                raw_url = m.group(1)
                clean_url = raw_url.replace(r'\/', '/').replace('\\', '')
                
                m_owner = re.search(r'username[\\"]+:[\\"]+([^\\"]+)', html)
                owner = m_owner.group(1) if m_owner else "instagram"
                
                m_cap = re.search(r'class="Caption"[^>]*>(.*?)</div>', html, re.DOTALL)
                caption = ""
                if m_cap:
                    caption = re.sub(r'<[^>]+>', '', m_cap.group(1)).strip()
                    if caption.startswith(owner):
                        caption = caption[len(owner):].strip()
                        
                filename = f"reel_{shortcode}.mp4"
                filepath = os.path.join(output_dir, filename)
                
                stream = requests.get(clean_url, headers={"User-Agent": "Mozilla/5.0"}, stream=True, timeout=35)
                if stream.status_code == 200:
                    with open(filepath, "wb") as f:
                        for chunk in stream.iter_content(chunk_size=65536):
                            if chunk:
                                f.write(chunk)
                                
                    if os.path.exists(filepath) and os.path.getsize(filepath) > 1000:
                        print(f"[Downloader] ✓ Fast-path extracted video via Instagram Embed ({os.path.getsize(filepath)//1024} KB)", file=sys.stderr)
                        return {
                            "success": True,
                            "type": "reel",
                            "id": shortcode,
                            "title": caption[:80] if caption else f"Instagram Reel {shortcode}",
                            "caption": caption,
                            "uploader": owner,
                            "owner": owner,
                            "duration": 0,
                            "local_file": filename,
                            "relative_url": f"/generated/downloads/{filename}",
                            "is_video": True,
                            "is_carousel": False,
                            "slides_count": 0,
                            "slides": []
                        }
    except Exception as e:
        print(f"[Downloader embed fast path notice: {e}]", file=sys.stderr)
    return None

def download_instagram_media(url, output_dir):
    os.makedirs(output_dir, exist_ok=True)
    shortcode = extract_shortcode(url)

    # ── 1. Ultra-Fast Path: Direct Instagram Embed Extraction (< 1 second) ────
    is_carousel_hint = False
    try:
        embed_result = download_via_embed(shortcode, output_dir)
        if embed_result and embed_result.get("success"):
            return embed_result
        if embed_result and embed_result.get("_is_carousel_hint"):
            is_carousel_hint = True
            print(f"[Downloader] Detected GraphSidecar carousel — skipping single-video yt-dlp path, using full mixed-carousel extractor...", file=sys.stderr)
    except Exception as embed_err:
        print(f"[Embed notice: {embed_err}]", file=sys.stderr)

    # ── 2. Fast Path: Single-Pass yt-dlp Stream Extractor (< 5 seconds, Reels only) ────────
    output_template = os.path.join(output_dir, f"{shortcode}.%(ext)s")
    scout_session = os.environ.get('INSTAGRAM_SESSION_ID') or os.environ.get('IG_SESSION_ID') or os.environ.get('SCOUT_SESSION_ID') or os.environ.get('INSTAGRAM_SESSIONID')
    clean_session = scout_session.strip().strip('"').strip("'") if scout_session else None
    if not is_carousel_hint:
      try:
        base_cmd = [
            sys.executable, "-m", "yt_dlp",
            "-f", "bv*+ba/b",
            "--merge-output-format", "mp4",
            "--concurrent-fragments", "4",
            "--no-mtime",
            "-o", output_template,
            "--print-json",
            "--no-playlist"
        ]
        # Try clean anonymous yt-dlp first if cookie might be expired, or retry without cookie on failure
        cmd = list(base_cmd)
        if clean_session:
            cmd.extend(["--add-header", f"Cookie: sessionid={clean_session}"])
        cmd.append(url)
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=45)
        if res.returncode != 0 and clean_session:
            print("[Downloader] ⚠️ Authenticated yt-dlp failed (expired cookie?) — retrying cleanly without cookie...", file=sys.stderr)
            anon_cmd = list(base_cmd) + [url]
            res = subprocess.run(anon_cmd, capture_output=True, text=True, timeout=45)
        if res.returncode == 0 and res.stdout.strip():
            # Find the JSON metadata line
            lines = [ln.strip() for ln in res.stdout.strip().split('\n') if ln.strip().startswith('{')]
            if lines:
                info = json.loads(lines[0])
                local_filename = f"{shortcode}.mp4"
                target_file_path = os.path.join(output_dir, local_filename)
                
                # Check if file was saved with shortcode or media id
                if not os.path.exists(target_file_path):
                    alt_id = info.get('id', '')
                    if alt_id and os.path.exists(os.path.join(output_dir, f"{alt_id}.mp4")):
                        local_filename = f"{alt_id}.mp4"
                        target_file_path = os.path.join(output_dir, local_filename)
                    elif os.path.exists(os.path.join(output_dir, f"{shortcode}.mkv")):
                        local_filename = f"{shortcode}.mkv"
                        target_file_path = os.path.join(output_dir, local_filename)

                if os.path.exists(target_file_path) and os.path.getsize(target_file_path) > 30000:
                    # Integrity verification via ffprobe
                    is_valid = True
                    try:
                        chk = subprocess.run(
                            ["ffprobe", "-v", "error", "-show_entries", "stream=codec_type", target_file_path],
                            capture_output=True, timeout=8
                        )
                        if chk.returncode != 0:
                            is_valid = False
                            print(f"[yt-dlp corrupt stream detected (code {chk.returncode}), falling back to Playwright]", file=sys.stderr)
                    except Exception:
                        pass

                    if is_valid:
                        caption = info.get('description') or info.get('title') or ''
                        uploader = info.get('uploader') or info.get('uploader_id') or 'instagram'
                        return {
                            "success": True,
                            "type": "video",
                            "id": shortcode,
                            "title": info.get('title', ''),
                            "caption": caption,
                            "uploader": uploader,
                            "owner": uploader,
                            "duration": info.get('duration', 0),
                            "width": info.get('width', 1080),
                            "height": info.get('height', 1920),
                            "thumbnail": info.get('thumbnail', ''),
                            "local_file": local_filename,
                            "relative_url": f"/generated/downloads/{local_filename}",
                            "is_video": True,
                            "is_carousel": False,
                            "slides_count": 0,
                            "slides": []
                        }
      except Exception as yt_err:
        print(f"[yt-dlp fast path notice: {yt_err} -> proceeding to Scoped Playwright Extractor]", file=sys.stderr)

    # ── 2. Playwright Scoped Post Media Extractor ─────────────────────────────
    try:
        result = asyncio.run(download_scoped_instagram_media(url, output_dir, shortcode))
        if result and result.get("success"):
            return result
        return {"success": False, "error": (result.get("error") if result else None) or "Could not extract media for this Instagram URL."}
    except Exception as e:
        return {"success": False, "error": str(e)}

if __name__ == '__main__':
    if len(sys.argv) < 3:
        print(json.dumps({"success": False, "error": "Usage: python instagram_downloader.py <url> <output_dir>"}))
        sys.exit(1)
    target_url = sys.argv[1]
    target_dir = sys.argv[2]
    res = download_instagram_media(target_url, target_dir)
    print(json.dumps(res))
