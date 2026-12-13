// Re-runnable browser checks of the jobs page's one filter form at 390px and 1280px, without JavaScript, and a 360–1440px width sweep.
// Needs a running build with demo data (npx tsx scripts/demo.ts seed). Usage: node scripts/check-filter-form.cjs [http://localhost:3000]
// eslint-disable-next-line @typescript-eslint/no-require-imports -- a plain Node script; Playwright is installed on the machine, not in package.json
const { chromium } = require('playwright');
const B = process.argv[2] || 'http://localhost:3000';
const results = [];
const check = (name, ok, extra = '') => { results.push([name, !!ok]); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`); };
const urlHas = (page, re, timeout = 8000) => page.waitForURL(re, { timeout }).then(() => true, () => false);
const go = async (page, u) => { await page.goto(B + u, { waitUntil: 'load' }); await page.waitForSelector('form#job-filters[data-live]', { state: 'attached', timeout: 15000 }); await page.waitForTimeout(300); };
const settle = (page) => page.waitForFunction(() => !document.documentElement.hasAttribute('data-filtering'), null, { timeout: 10000 }).catch(() => {});
async function watchLoading(page) {
  await page.evaluate(() => {
    window.__sawLoading = false;
    new MutationObserver(() => { if (document.documentElement.hasAttribute('data-filtering')) window.__sawLoading = true; })
      .observe(document.documentElement, { attributes: true, attributeFilter: ['data-filtering'] });
  });
}
async function pick(page, field, text) {
  const input = page.locator(`#job-filters input[data-combobox-input="${field}"]`);
  await input.click();
  await input.fill(text);
  await page.locator('[role="option"]', { hasText: text }).first().click();
}

(async () => {
  const browser = await chromium.launch();

  // ---------- 1280px ----------
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    await go(page, '/jobs');
    check('desktop: one filter form on the page', (await page.locator('form#job-filters').count()) === 1 && (await page.locator('form[role="search"][aria-label="Filter jobs"]').count()) === 1);
    check('desktop: the Filters disclosure is hidden, the form shows in the sidebar', !(await page.locator('[data-mobile-filters]').isVisible()) && (await page.locator('#job-filters').isVisible()));
    const col = page.locator('aside > div').first();
    const st = await col.evaluate((e) => { const c = getComputedStyle(e); return { pos: c.position, oy: c.overflowY, top: c.top }; });
    check('desktop: sidebar is sticky and scrolls on its own', st.pos === 'sticky' && st.oy === 'auto', JSON.stringify(st));
    await page.mouse.wheel(0, 1500); await page.waitForTimeout(400);
    const top = await col.evaluate((e) => e.getBoundingClientRect().top);
    check('desktop: sidebar stays in view after scrolling the page', Math.abs(top - 96) < 2, `top=${top}`);
    const canScroll = await col.evaluate((e) => e.scrollHeight > e.clientHeight);
    check('desktop: the column itself scrolls (taller than the window)', canScroll);
    await page.evaluate(() => window.scrollTo(0, 0));
    check('desktop: keyword box with visible "What" label at the top of the column', await page.locator('label[for="job-filters-q"]').isVisible() && (await page.locator('#job-filters-q').isVisible()));
    check('desktop: keyword field belongs to the form', await page.evaluate(() => document.querySelector('input[name="q"]').form?.id === 'job-filters'));
    check('desktop: no Search button beside the keyword (phones only)', !(await page.locator('button[form="job-filters"]', { hasText: 'Search' }).isVisible()));
    check('desktop: "In job titles only", Remote, Hide options, More filters shown', await page.getByLabel('In job titles only').isVisible() && await page.locator('#job-filters input[name=remote]').isVisible() && await page.locator('#job-filters input[name=hidelocal]').isVisible() && await page.locator('#job-filters input[name=hidesecond]').isVisible() && await page.locator('#job-filters summary.more-toggle').isVisible());
    check('desktop: "Show jobs" hidden once filters apply by themselves', !(await page.locator('[data-show-jobs]').isVisible()));
    check('desktop: only one "Clear" shown, and it clears everything', (await page.locator('#job-filters a:visible', { hasText: 'Clear' }).count()) === 1 && (await page.locator('#job-filters a:visible', { hasText: 'Clear' }).getAttribute('href')) === '/jobs');
    await watchLoading(page);
    await page.locator('#job-filters input[name=remote]').check();
    check('desktop: ticking Remote submits at once', await urlHas(page, /remote=1/));
    await settle(page);
    check('desktop: loading indicator showed while results loaded', await page.evaluate(() => window.__sawLoading));
    check('desktop: Remote still ticked after redraw', await page.locator('#job-filters input[name=remote]').isChecked());
    await page.locator('#job-filters input[name=hidelocal]').check();
    check('desktop: a Hide option submits at once (with Remote kept)', await urlHas(page, /remote=1.*hidelocal=1|hidelocal=1.*remote=1/));
    await settle(page);
    // keyword
    await page.locator('#job-filters-q').click();
    await page.keyboard.type('officer');
    await page.keyboard.press('Enter');
    check('desktop: Enter in the keyword box searches', await urlHas(page, /q=officer/));
    await settle(page); await page.waitForTimeout(300);
    check('desktop: the cursor stays in the keyword box after results update', await page.evaluate(() => document.activeElement?.id === 'job-filters-q'));
    await page.keyboard.type('data, finance,');
    check('desktop: commas split keywords (one search, three chips)', await urlHas(page, /q=officer%2C(\+|%20)data%2C(\+|%20)finance/));
    await settle(page); await page.waitForTimeout(300);
    check('desktop: three keyword chips shown', (await page.locator('[aria-label^="Keywords: vacancies matching"] li').count()) === 3);
    check('desktop: cursor still in the keyword box after the comma search', await page.evaluate(() => document.activeElement?.id === 'job-filters-q'));
    await page.getByLabel('In job titles only').check();
    check('desktop: "In job titles only" submits', await urlHas(page, /intitle=1/));
    await settle(page); await page.waitForTimeout(300);
    check('desktop: focus back on "In job titles only" after redraw', await page.evaluate(() => document.activeElement?.getAttribute('name') === 'intitle'));
    // pickers: start clean
    await go(page, '/jobs');
    await pick(page, 'org', 'Demo Development Agency');
    check('desktop: choosing an organization submits', await urlHas(page, /org=demo-development-agency/));
    await settle(page); await page.waitForTimeout(300);
    await pick(page, 'org', 'Sample Relief Network');
    check('desktop: a second organization is added (multi-choice)', await urlHas(page, /org=demo-development-agency.*org=sample-relief-network|org=demo-development-agency%2Csample-relief-network/));
    await settle(page); await page.waitForTimeout(300);
    check('desktop: organization chips in the picker', (await page.locator('#job-filters [aria-label="Chosen organizations"] li').count()) === 2);
    await pick(page, 'where', 'Kenya');
    check('desktop: choosing a place submits', await urlHas(page, /kenya/));
    await settle(page); await page.waitForTimeout(300);
    await pick(page, 'where', 'Switzerland');
    check('desktop: a second place is added (multi-choice)', await urlHas(page, /kenya.*switzerland/));
    await settle(page); await page.waitForTimeout(300);
    check('desktop: place chips in the picker', (await page.locator('#job-filters [aria-label="Chosen places"] li').count()) === 2);
    // More filters
    await page.locator('#job-filters summary.more-toggle').click();
    await page.locator('#job-filters select[name=posted]').selectOption('7');
    check('desktop: a select under More filters submits', await urlHas(page, /posted=7/));
    await settle(page); await page.waitForTimeout(300);
    check('desktop: More filters stays open after redraw', await page.locator('#job-filters details[data-fold=more]').evaluate((d) => d.open));
    // Back / forward
    await page.goBack(); await settle(page); await page.waitForTimeout(500);
    check('desktop: Back redraws the form from the address', !page.url().includes('posted=7') && (await page.locator('#job-filters select[name=posted]').inputValue()) === '' && (await page.locator('#job-filters [aria-label="Chosen places"] li').count()) === 2);
    await page.goForward(); await settle(page); await page.waitForTimeout(500);
    check('desktop: Forward redraws it again', (await page.locator('#job-filters select[name=posted]').inputValue()) === '7');
    // remove a chip above the results
    await go(page, '/jobs?remote=1&hidelocal=1');
    await page.locator('section a[aria-label="Remove filter Remote / home-based"]').click();
    await page.waitForURL((u) => !u.toString().includes('remote=1'), { timeout: 8000 }).catch(() => {});
    await settle(page); await page.waitForTimeout(400);
    check('desktop: removing a chip redraws the form (Remote unticked, Hide local kept)', !(await page.locator('#job-filters input[name=remote]').isChecked()) && await page.locator('#job-filters input[name=hidelocal]').isChecked());
    await ctx.close();
  }

  // ---------- 390px ----------
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    await go(page, '/jobs?remote=1&hidelocal=1');
    const panel = page.locator('[data-filter-panel]');
    const card = page.locator('[data-mobile-filters]').locator('..');
    check('phone: panel closed until "Show" is tapped', !(await panel.isVisible()) && !(await page.locator('[data-mobile-filters]').evaluate((d) => d.open)));
    check('phone: count badge "2 on"', (await page.locator('[data-mobile-filters] summary').innerText()).includes('2 on'));
    const closedStyle = await card.evaluate((e) => { const c = getComputedStyle(e); return c.borderTopColor + '|' + c.backgroundColor; });
    check('phone: chips of filters in use under the panel, with "Clear filters"', (await page.locator('ul[aria-label="Filters in use"]:visible li').count()) >= 3 && await page.locator('a:visible', { hasText: 'Clear filters' }).isVisible());
    check('phone: separate keyword box above the panel, same form', await page.locator('#job-filters-q').isVisible() && await page.locator('button[form="job-filters"]:visible', { hasText: 'Search' }).isVisible() && await page.evaluate(() => document.querySelector('input[name="q"]').form?.id === 'job-filters'));
    check('phone: keyword label is for screen readers only', await page.locator('label[for="job-filters-q"]').evaluate((l) => getComputedStyle(l).position === 'absolute' && l.getBoundingClientRect().width <= 1));
    await page.locator('[data-mobile-filters] summary').tap();
    await page.waitForTimeout(200);
    check('phone: "Show" opens the panel', await panel.isVisible() && await page.locator('#job-filters input[name=hidevol]').isVisible());
    const openStyle = await card.evaluate((e) => { const c = getComputedStyle(e); return c.borderTopColor + '|' + c.backgroundColor; });
    check('phone: tinted outline turns plain when open', closedStyle !== openStyle && openStyle.includes('rgb(255, 255, 255)'), `${closedStyle} -> ${openStyle}`);
    const u0 = page.url();
    await page.locator('#job-filters input[name=hidevol]').check();
    await page.waitForTimeout(1500);
    check('phone: ticking a filter does NOT submit', page.url() === u0);
    const bar = page.locator('[data-show-jobs]').locator('..');
    check('phone: "Show jobs" / "Clear" bar is sticky and visible', await page.locator('[data-show-jobs]').isVisible() && (await bar.evaluate((e) => getComputedStyle(e).position)) === 'sticky' && (await bar.locator('a:visible', { hasText: 'Clear' }).count()) === 1);
    const barBox = await bar.boundingBox();
    check('phone: the bar sits at the bottom of the screen while the panel scrolls', barBox && Math.abs(barBox.y + barBox.height - 844) < 3, JSON.stringify(barBox));
    await watchLoading(page);
    await page.locator('[data-show-jobs]').tap();
    check('phone: "Show jobs" submits the ticked filters', await urlHas(page, /hidevol=1/));
    await settle(page); await page.waitForTimeout(400);
    check('phone: loading indicator showed', await page.evaluate(() => window.__sawLoading));
    check('phone: the panel is closed again after submitting', !(await panel.isVisible()) && !(await page.locator('[data-mobile-filters]').evaluate((d) => d.open)));
    check('phone: badge now "3 on"', (await page.locator('[data-mobile-filters] summary').innerText()).includes('3 on'));
    // keyword box carries the filters; cursor stays
    await page.locator('#job-filters-q').tap();
    await page.keyboard.type('officer');
    await page.keyboard.press('Enter');
    check('phone: keyword search keeps the filters (one form)', await urlHas(page, /(?=.*q=officer)(?=.*remote=1)(?=.*hidevol=1)/));
    await settle(page); await page.waitForTimeout(400);
    check('phone: the cursor stays in the keyword box after results update', await page.evaluate(() => document.activeElement?.id === 'job-filters-q'));
    await page.keyboard.type('data,');
    check('phone: commas split keywords and search', await urlHas(page, /q=officer%2C(\+|%20)data/));
    await settle(page); await page.waitForTimeout(300);
    // Clear in the bar keeps keywords
    await page.locator('[data-mobile-filters] summary').tap();
    const clearHref = await page.locator('[data-show-jobs]').locator('..').locator('a:visible', { hasText: 'Clear' }).getAttribute('href');
    check('phone: "Clear" in the bar keeps the keywords', /q=officer/.test(clearHref) && !/remote/.test(clearHref), clearHref);
    // submitting from the keyword box with the panel open closes it
    await page.locator('#job-filters input[name=hideconsult]').check();
    await page.locator('button[form="job-filters"]', { hasText: 'Search' }).tap();
    check('phone: the keyword box\'s Search button sends the panel\'s filters too', await urlHas(page, /hideconsult=1/));
    await settle(page); await page.waitForTimeout(400);
    check('phone: panel closed after that search', !(await panel.isVisible()));
    // back
    await page.goBack(); await settle(page); await page.waitForTimeout(500);
    check('phone: Back redraws the form from the address', !page.url().includes('hideconsult') && !(await page.locator('#job-filters input[name=hideconsult]').isChecked()));
    // removing a chip under the panel
    await go(page, '/jobs?remote=1&hidelocal=1');
    await page.locator('ul[aria-label="Filters in use"]:visible a[aria-label="Remove filter Remote / home-based"]').tap();
    await page.waitForURL((u) => !u.toString().includes('remote=1'), { timeout: 8000 }).catch(() => {});
    await settle(page); await page.waitForTimeout(400);
    check('phone: removing a chip redraws the form and the badge', !(await page.locator('#job-filters input[name=remote]').isChecked()) && (await page.locator('[data-mobile-filters] summary').innerText()).includes('1 on'));
    await ctx.close();
  }

  // ---------- without JavaScript ----------
  for (const w of [390, 1280]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, javaScriptEnabled: false });
    const page = await ctx.newPage();
    await page.goto(B + '/jobs', { waitUntil: 'load' });
    if (w === 390) {
      await page.locator('[data-mobile-filters] summary').click();
      check('no JS, phone: "Show" opens the panel', await page.locator('[data-filter-panel]').isVisible());
    }
    await page.locator('#job-filters input[name=remote]').check();
    await page.locator('[data-show-jobs]').click();
    await page.waitForLoadState('load');
    check(`no JS, ${w}px: the form submits by its button`, /remote=1/.test(page.url()));
    await ctx.close();
  }

  // ---------- width sweep ----------
  {
    const bad = [];
    const ctx = await browser.newContext({ viewport: { width: 360, height: 800 } });
    const page = await ctx.newPage();
    for (const url of ['/jobs', '/jobs?remote=1&hidelocal=1&q=officer']) {
      for (let w = 360; w <= 1440; w += 40) {
        await page.setViewportSize({ width: w, height: 800 });
        await page.goto(B + url, { waitUntil: 'load' }); await page.waitForTimeout(500);
        for (const open of [false, true]) {
          if (open) await page.evaluate(() => { const d = document.querySelector('[data-mobile-filters]'); if (d) d.open = true; document.querySelectorAll('details[data-fold]').forEach((x) => (x.open = true)); });
          const over = await page.evaluate(() => {
            const W = document.documentElement.clientWidth;
            let worst = null;
            for (const el of document.querySelectorAll('body *')) {
              const r = el.getBoundingClientRect();
              if (!r.width || !r.height) continue;
              const cs = getComputedStyle(el);
              if (cs.visibility === 'hidden' || cs.position === 'fixed') continue;
              if (r.right <= W + 1) continue;
              // What an ancestor that clips its overflow (a card with overflow-hidden) cuts off is not seen.
              let right = r.right;
              for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
                const ac = getComputedStyle(a);
                // Inside a fixed layer (the feedback button, tucked half off the edge on purpose): never widens the page.
                if (ac.position === 'fixed') { right = 0; break; }
                if (ac.overflowX !== 'visible') right = Math.min(right, a.getBoundingClientRect().right);
              }
              if (right > W + 1 && (!worst || right > worst.r)) worst = { r: Math.round(right), tag: el.tagName, cls: String(el.className).slice(0, 60) };
            }
            return { W, sw: document.documentElement.scrollWidth, worst };
          });
          if (over.worst || over.sw > over.W) bad.push({ url, w, open, ...over });
        }
      }
    }
    check('width sweep 360–1440px, panel open and closed: nothing wider than the screen', bad.length === 0, bad.length ? JSON.stringify(bad.slice(0, 5)) : '');
    await ctx.close();
  }

  await browser.close();
  const failed = results.filter((r) => !r[1]).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
