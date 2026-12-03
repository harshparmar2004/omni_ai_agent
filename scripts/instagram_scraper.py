import sys
import os
import re
import json
import asyncio
import random
import datetime
from urllib.parse import unquote
from playwright.async_api import async_playwright

def build_scout_cookies():
    cookies = [
        {"name": "ig_nrcb", "value": "1", "domain": ".instagram.com", "path": "/", "secure": True},
        {"name": "ig_did", "value": "C8D5A1E2-F4B3-4A5C-9D8E-7B6A5C4D3E2F", "domain": ".instagram.com", "path": "/", "secure": True}
    ]
    scout_session = (
        os.environ.get('INSTAGRAM_SESSION_ID')
        or os.environ.get('IG_SESSION_ID')
        or os.environ.get('SCOUT_SESSION_ID')
        or os.environ.get('INSTAGRAM_SESSIONID')
    )
    if scout_session:
        scout_clean = scout_session.strip().strip('"').strip("'")
        if scout_clean.lower().startswith('sessionid='):
            scout_clean = scout_clean.split('=', 1)[1].strip()
        if scout_clean:
            cookies.append({
                "name": "sessionid",
                "value": scout_clean,
                "domain": ".instagram.com",
                "path": "/",
                "secure": True,
                "httpOnly": True,
                "sameSite": "None"
            })
            # Auto-derive ds_user_id from numeric prefix of sessionid (required by IG web GraphQL)
            decoded = unquote(scout_clean)
            uid_prefix = decoded.split(':', 1)[0].strip()
            if uid_prefix.isdigit():
                cookies.append({
                    "name": "ds_user_id",
                    "value": uid_prefix,
                    "domain": ".instagram.com",
                    "path": "/",
                    "secure": True,
                    "sameSite": "None"
                })
            return cookies, True
    return cookies, False

def shortcode_to_snowflake(sc):
    """
    Decodes an Instagram base64 shortcode into a 64-bit Snowflake Media ID
    and calculates the exact UTC post publication timestamp to the millisecond.
    Instagram epoch: 1314220021721 (Aug 24, 2011)
    """
    alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
    media_id = 0
    for char in sc:
        idx = alphabet.find(char)
        if idx == -1:
            return 0, None
        media_id = (media_id * 64) + idx
    
    # 41-bit millisecond timestamp offset
    ms = (media_id >> 23) + 1314220021721
    try:
        dt = datetime.datetime.fromtimestamp(ms / 1000.0, datetime.timezone.utc)
        return media_id, dt
    except Exception:
        return media_id, None

STEALTH_JS = """
Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
window.chrome = { runtime: {} };
Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] });
Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] });
"""

if sys.stdout and hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')
if sys.stderr and hasattr(sys.stderr, 'reconfigure'):
    sys.stderr.reconfigure(encoding='utf-8')

def parse_instagram_url(url):
    clean_url = url.strip()
    # Match post / reel / p (with or without username prefix like /github/p/...)
    post_match = re.search(r'instagram\.com/(?:[A-Za-z0-9_.-]+/)?(?:p|reel|tv)/([A-Za-z0-9_-]+)', clean_url)
    if post_match:
        return {'type': 'post', 'shortcode': post_match.group(1), 'url': clean_url}
    
    # Match profile
    profile_match = re.search(r'instagram\.com/([A-Za-z0-9_.-]+)', clean_url)
    if profile_match:
        username = profile_match.group(1).replace('/', '')
        if username not in ['explore', 'reels', 'stories', 'direct', 'accounts', 'p', 'reel', 'tv']:
            return {'type': 'profile', 'username': username, 'url': clean_url}
    
    # Fallback assuming raw username if no slashes
    if not clean_url.startswith('http') and '/' not in clean_url:
        return {'type': 'profile', 'username': clean_url.replace('@', ''), 'url': f'https://www.instagram.com/{clean_url.replace("@", "")}/'}

    return {'type': 'unknown', 'url': clean_url}

async def scrape_post(shortcode, url):
    async with async_playwright() as p:
        browser = await p.chromium.launch(
            headless=True,
            args=[
                "--no-sandbox",
                "--disable-setuid-sandbox",
                "--disable-dev-shm-usage",
                "--disable-blink-features=AutomationControlled"
            ]
        )
        context = await browser.new_context(
            user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
            viewport={"width": random.randint(1260, 1360), "height": random.randint(780, 880)},
            locale="en-US"
        )
        # Pre-seed consent & Scout Account session cookies
        try:
            post_cookies, _ = build_scout_cookies()
            await context.add_cookies(post_cookies)
        except Exception:
            pass

        await context.add_init_script(STEALTH_JS)
        page = await context.new_page()
        try:
            target_url = f"https://www.instagram.com/p/{shortcode}/"
            await page.goto(target_url, timeout=20000, wait_until="domcontentloaded")
            await page.wait_for_timeout(random.randint(1800, 3200))
            await page.mouse.wheel(0, random.randint(150, 350))
            await page.wait_for_timeout(random.randint(600, 1200))

            meta_data = await page.evaluate("""() => {
                return {
                    title: document.title || '',
                    meta_desc: document.querySelector('meta[property="og:description"]')?.content || document.querySelector('meta[name="description"]')?.content || '',
                    meta_image: document.querySelector('meta[property="og:image"]')?.content || '',
                    meta_title: document.querySelector('meta[property="og:title"]')?.content || ''
                };
            }""")
            title = meta_data.get('title', '')
            meta_desc = meta_data.get('meta_desc', '')
            meta_image = meta_data.get('meta_image', '')
            meta_title = meta_data.get('meta_title', '')

            # Extract likes and caption from meta_desc (Format: "123 likes, 4 comments - username on date: "caption"")
            likes_match = re.search(r'([\d,KkMm.]+)\s+likes', meta_desc)
            comments_match = re.search(r'([\d,KkMm.]+)\s+comments', meta_desc)
            owner_match = re.search(r'-\s+([^\s]+)\s+on', meta_desc)
            caption_match = re.search(r':\s+"(.*)"', meta_desc, re.DOTALL)

            likes = likes_match.group(1) if likes_match else "0"
            comments = comments_match.group(1) if comments_match else "0"
            owner = owner_match.group(1) if owner_match else ""
            caption = caption_match.group(1) if caption_match else (meta_desc or title)

            # Extract hashtags
            hashtags = re.findall(r'#([A-Za-z0-9_]+)', caption)

            # Extract Hook (first sentence or non-empty line)
            lines = [l.strip() for l in caption.split('\n') if l.strip() and not l.strip().startswith('#')]
            hook = lines[0] if len(lines) > 0 else title

            # Detect topic/technology
            tech_match = re.search(r'\b(python|langchain|docker|fastapi|react|next\.?js|rust|kubernetes|k8s|sql|dsa|ai|ml|pytorch|tensorflow|bun|mojo|go|golang|redis|aws)\b', caption, re.I)
            detected_topic = tech_match.group(1).title() if tech_match else hook[:40]

            mid, dt = shortcode_to_snowflake(shortcode)
            return {
                "success": True,
                "type": "post",
                "shortcode": shortcode,
                "media_id": str(mid) if mid else None,
                "posted_at": dt.isoformat() if dt else None,
                "url": target_url,
                "owner": owner,
                "caption": caption,
                "hook": hook,
                "likes": likes,
                "comments": comments,
                "thumbnail_url": meta_image,
                "hashtags": hashtags[:10],
                "detected_topic": detected_topic
            }
        except Exception as e:
            return {
                "success": False,
                "type": "post",
                "shortcode": shortcode,
                "error": str(e)
            }
        finally:
            await browser.close()

async def scrape_profile(username, url):
    async with async_playwright() as p:
        browser = await p.chromium.launch(
            headless=True,
            args=[
                "--no-sandbox",
                "--disable-setuid-sandbox",
                "--disable-dev-shm-usage",
                "--disable-blink-features=AutomationControlled",
                "--disable-features=IsolateOrigins,site-per-process"
            ]
        )
        context = await browser.new_context(
            user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
            viewport={"width": random.randint(1260, 1360), "height": random.randint(780, 880)},
            locale="en-US"
        )
        # Pre-seed consent & Scout Account session cookies
        try:
            profile_cookies, has_scout = build_scout_cookies()
            if has_scout:
                sys.stderr.write("[Scraper] 🔑 Authenticated Scout Account session + ds_user_id loaded.\n")
            await context.add_cookies(profile_cookies)
        except Exception as ce:
            sys.stderr.write(f"[Scraper] Cookie setup note: {str(ce)}\n")

        await context.add_init_script(STEALTH_JS)
        page = await context.new_page()
        try:
            # Primary target: /{username}/ to capture both Reels and Feed Posts/Carousels/Flyers
            target_url = f"https://www.instagram.com/{username}/"
            sys.stderr.write(f"[Scraper] Navigating to {target_url}...\n")
            await page.goto(target_url, timeout=25000, wait_until="domcontentloaded")
            try:
                await page.wait_for_selector('a[href*="/p/"], a[href*="/reel/"]', timeout=6500)
            except Exception:
                await page.wait_for_timeout(random.randint(2200, 3200))

            # 1. Active European / Datacenter Cookie Consent Acceptor
            cookie_btn_texts = [
                "Allow all cookies", "Decline optional cookies",
                "Allow essential and optional cookies", "Only allow essential cookies",
                "Accept All", "Accept", "Allow"
            ]
            for btn_text in cookie_btn_texts:
                try:
                    btn = page.locator(f'button:has-text("{btn_text}")').first
                    if await btn.is_visible(timeout=1000):
                        sys.stderr.write(f"[Scraper] Found cookie consent button '{btn_text}', clicking...\n")
                        await btn.click()
                        await page.wait_for_timeout(1500)
                        break
                except Exception:
                    pass

            await page.mouse.wheel(0, random.randint(250, 480))
            await page.wait_for_timeout(random.randint(800, 1500))

            # 2. Dismiss any login dialog overlays & unblock scrolling
            try:
                await page.keyboard.press("Escape")
                await page.wait_for_timeout(300)
                await page.evaluate("""
                    () => {
                        try {
                            const dialogs = document.querySelectorAll('div[role="dialog"], [aria-label*="Close"], [aria-label*="close"]');
                            dialogs.forEach(d => {
                                if (d.tagName === 'BUTTON' || d.getAttribute('role') === 'button') {
                                    d.click();
                                } else if (d.getAttribute('role') === 'dialog') {
                                    d.remove();
                                }
                            });
                            const backdrops = document.querySelectorAll('div[style*="position: fixed"], div[style*="opacity"]');
                            backdrops.forEach(b => {
                                if (parseInt(window.getComputedStyle(b).zIndex || '0') > 10) {
                                    b.remove();
                                }
                            });
                            document.body.style.overflow = 'auto';
                            document.documentElement.style.overflow = 'auto';
                        } catch(e) {}
                    }
                """)
            except Exception:
                pass

            # 3. Extract shortcodes from both /reel/ and /p/ elements with media_type detection
            dom_items = await page.evaluate(r"""() => {
                const links = Array.from(document.querySelectorAll('a[href*="/reel/"], a[href*="/p/"]'));
                const results = [];
                for (const a of links) {
                    const href = a.getAttribute('href') || '';
                    const m = href.match(/\/(?:[A-Za-z0-9_.-]+\/)?(reel|p)\/([A-Za-z0-9_-]{9,13})/);
                    if (m) {
                        const kind = m[1];
                        const sc = m[2];
                        const svgLabel = (a.querySelector('svg')?.getAttribute('aria-label') || '').toLowerCase();
                        let mediaType = (kind === 'reel') ? 'reel' : 'image';
                        if (svgLabel.includes('clip') || svgLabel.includes('reel') || svgLabel.includes('video')) {
                            mediaType = 'reel';
                        } else if (svgLabel.includes('carousel') || svgLabel.includes('slides') || svgLabel.includes('multiple') || svgLabel.includes('post carousel')) {
                            mediaType = 'carousel';
                        }
                        if (!results.some(r => r.shortcode === sc)) {
                            results.push({ shortcode: sc, kind: kind, mediaType: mediaType });
                        }
                    }
                }
                return results;
            }""")

            # 4. Extract from raw HTML regex fallback (both /reel/ and /p/)
            main_final_url = page.url
            raw_html = await page.content()
            html_matches = re.findall(r'/(?:[A-Za-z0-9_.-]+/)?(reel|p)/([A-Za-z0-9_-]{9,13})', raw_html)

            excluded = {'explore', 'reels', 'stories', 'direct', 'accounts', 'developer', 'about', 'legal', 'privacy', 'login'}
            clean_candidates = []
            seen_sc = set()

            for item in dom_items:
                sc = item.get('shortcode')
                if sc and sc.lower() not in excluded and len(sc) >= 9 and sc not in seen_sc:
                    seen_sc.add(sc)
                    clean_candidates.append({
                        "shortcode": sc,
                        "kind": item.get('kind', 'reel'),
                        "media_type": item.get('mediaType', 'reel' if item.get('kind') == 'reel' else 'image')
                    })

            for kind, sc in html_matches:
                if sc and sc.lower() not in excluded and len(sc) >= 9 and sc not in seen_sc:
                    seen_sc.add(sc)
                    clean_candidates.append({
                        "shortcode": sc,
                        "kind": kind,
                        "media_type": 'reel' if kind == 'reel' else 'image'
                    })

            # 5. ALWAYS scan /{username}/reels/ tab alongside main grid so pages with separate
            # photo grids and Reels tabs ALWAYS return BOTH their newest Posts/Carousels AND newest Reels!
            reels_target = f"https://www.instagram.com/{username}/reels/"
            sys.stderr.write(f"[Scraper] Scanning reels tab to capture Reels alongside Posts: {reels_target}...\n")
            try:
                await page.goto(reels_target, timeout=25000, wait_until="domcontentloaded")
                # Actively wait for /reel/ cards to hydrate (fixed 2s sleep often returned 0-1 reels on slower loads)
                try:
                    await page.wait_for_selector('a[href*="/reel/"]', timeout=6500)
                except Exception:
                    await page.wait_for_timeout(3200)
                try:
                    await page.keyboard.press("Escape")
                    await page.wait_for_timeout(300)
                    await page.evaluate("""() => {
                        document.querySelectorAll('div[role="dialog"]').forEach(d => d.remove());
                        document.body.style.overflow = 'auto';
                    }""")
                    await page.mouse.wheel(0, 480)
                    await page.wait_for_timeout(1200)
                except Exception:
                    pass
                reels_dom = await page.evaluate(r"""() => {
                    const links = Array.from(document.querySelectorAll('a[href*="/reel/"], a[href*="/reels/"]'));
                    return links.map(a => {
                        const m = (a.getAttribute('href') || '').match(/\/(?:[A-Za-z0-9_.-]+\/)?reels?\/([A-Za-z0-9_-]{9,13})/);
                        return m ? m[1] : null;
                    }).filter(Boolean);
                }""")
                reels_html = await page.content()
                reels_html_matches = re.findall(r'/(?:[A-Za-z0-9_.-]+/)?reel/([A-Za-z0-9_-]{9,13})', reels_html)
                for sc in list(reels_dom) + list(reels_html_matches):
                    if sc and sc.lower() not in excluded and len(sc) >= 9:
                        existing_idx = next((idx for idx, item in enumerate(clean_candidates) if item["shortcode"] == sc), None)
                        if existing_idx is not None:
                            # Upgrade misclassified /p/ video links to true 'reel' when present on the Reels tab
                            clean_candidates[existing_idx]["media_type"] = "reel"
                            clean_candidates[existing_idx]["kind"] = "reel"
                        elif sc not in seen_sc:
                            seen_sc.add(sc)
                            clean_candidates.append({
                                "shortcode": sc,
                                "kind": "reel",
                                "media_type": "reel"
                            })
            except Exception as p_err:
                sys.stderr.write(f"[Scraper] Reels tab notice: {str(p_err)}\n")

            meta_desc_match = re.search(r'<meta\s+(?:property|name)="(?:og:description|description)"\s+content="([^"]*)"', raw_html, re.I)
            meta_desc = meta_desc_match.group(1) if meta_desc_match else ""
            meta_img_match = re.search(r'<meta\s+property="og:image"\s+content="([^"]*)"', raw_html, re.I)
            meta_image = meta_img_match.group(1) if meta_img_match else ""

            # Decode and sort all candidates strictly by 64-bit Snowflake Media ID (Newest timestamp first)
            now_utc = datetime.datetime.now(datetime.timezone.utc)
            enriched_candidates = []
            for item in clean_candidates:
                sc = item["shortcode"]
                mid, dt = shortcode_to_snowflake(sc)
                if mid > 0 and dt:
                    age_hours = (now_utc - dt).total_seconds() / 3600.0
                    enriched_candidates.append({
                        "shortcode": sc,
                        "kind": item["kind"],
                        "media_type": item["media_type"],
                        "media_id": mid,
                        "posted_at": dt.isoformat(),
                        "age_hours": age_hours
                    })

            # Sort descending by media_id (highest media_id is strictly the newest post/reel)
            enriched_candidates.sort(key=lambda x: x["media_id"], reverse=True)

            # Keep Posts/Carousels and Reels in SEPARATE guaranteed slots (up to 6 newest Posts + 6 newest Reels)
            # strictly prioritizing items posted within the last 5 hours first, then newest overall!
            all_posts = [c for c in enriched_candidates if c["media_type"] != "reel"]
            all_reels = [c for c in enriched_candidates if c["media_type"] == "reel"]

            fresh_posts_5h = [c for c in all_posts if c["age_hours"] <= 5.0]
            fresh_reels_5h = [c for c in all_reels if c["age_hours"] <= 5.0]

            fresh_posts = all_posts[:6]
            fresh_reels = all_reels[:6]

            fresh_candidates = fresh_posts + fresh_reels
            fresh_candidates.sort(key=lambda x: x["media_id"], reverse=True)

            unique_posts = [
                f"https://www.instagram.com/{'reel' if c['media_type'] == 'reel' else 'p'}/{c['shortcode']}/"
                for c in fresh_candidates
            ]
            detailed_posts = [
                {
                    "shortcode": c["shortcode"],
                    "url": f"https://www.instagram.com/{'reel' if c['media_type'] == 'reel' else 'p'}/{c['shortcode']}/",
                    "posted_at": c["posted_at"],
                    "age_hours": round(c["age_hours"], 2),
                    "is_under_5h": c["age_hours"] <= 5.0,
                    "media_id": str(c["media_id"]),
                    "media_type": c["media_type"],
                    "kind": c["kind"]
                }
                for c in fresh_candidates
            ]
            newest_post_age = round(fresh_posts[0]["age_hours"], 1) if fresh_posts else None
            newest_reel_age = round(fresh_reels[0]["age_hours"], 1) if fresh_reels else None
            sys.stderr.write(
                f"[Scraper] Finished @{username}. Extracted {len(fresh_posts)} posts ({len(fresh_posts_5h)} <=5h, newest: {newest_post_age}h) "
                f"+ {len(fresh_reels)} reels ({len(fresh_reels_5h)} <=5h, newest: {newest_reel_age}h).\n"
            )

            followers_match = re.search(r'([\d,KkMm.]+)\s+Followers', meta_desc)
            following_match = re.search(r'([\d,KkMm.]+)\s+Following', meta_desc)
            posts_match = re.search(r'([\d,KkMm.]+)\s+Posts', meta_desc)
            bio_match = re.search(r':\s+"(.*)"', meta_desc, re.DOTALL)

            login_wall_blocked = (
                len(detailed_posts) == 0 and (
                    '/accounts/login' in main_final_url
                    or '/accounts/login' in (page.url or '')
                    or '/challenge/' in main_final_url
                    or 'login' in (raw_html[:3000].lower())
                )
            )
            if login_wall_blocked:
                sys.stderr.write(f"[Scraper] ⚠️ Instagram login wall blocked @{username} (URL: {main_final_url}).\n")

            return {
                "success": not login_wall_blocked,
                "blocked": login_wall_blocked,
                "block_reason": "instagram_login_wall" if login_wall_blocked else None,
                "current_url": main_final_url,
                "type": "profile",
                "username": username,
                "url": target_url,
                "followers": followers_match.group(1) if followers_match else "N/A",
                "following": following_match.group(1) if following_match else "N/A",
                "posts_count": posts_match.group(1) if posts_match else "N/A",
                "bio": bio_match.group(1) if bio_match else meta_desc,
                "profile_pic": meta_image,
                "recent_post_urls": unique_posts,
                "posts": detailed_posts
            }
        except Exception as e:
            sys.stderr.write(f"[Scraper Error] @{username}: {str(e)}\n")
            return {
                "success": False,
                "type": "profile",
                "username": username,
                "error": str(e)
            }
        finally:
            await browser.close()

async def main():
    args = [a for a in sys.argv[1:] if not a.startswith('-')]
    if not args:
        print(json.dumps({"success": False, "error": "No URL or username provided"}))
        return

    raw_input = args[0]
    parsed = parse_instagram_url(raw_input)

    if parsed['type'] == 'post':
        res = await scrape_post(parsed['shortcode'], parsed['url'])
        print(json.dumps(res))
    elif parsed['type'] == 'profile':
        res = await scrape_profile(parsed['username'], parsed['url'])
        print(json.dumps(res))
    else:
        print(json.dumps({"success": False, "error": f"Could not determine Instagram URL format for: {raw_input}"}))

if __name__ == '__main__':
    asyncio.run(main())
