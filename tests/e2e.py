# End-to-end walk-through on a phone-sized viewport.
# Usage: python3 -m http.server 8765 (in repo root) then python3 tests/e2e.py
import os, sys, json
from playwright.sync_api import sync_playwright

BASE = os.environ.get('BASE', 'http://localhost:8765/')
OUT = os.environ.get('OUT', '/tmp/shots')
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
os.makedirs(OUT, exist_ok=True)
errors = []

def shot(pg, name, full=True):
    pg.wait_for_timeout(250)
    pg.screenshot(path=f'{OUT}/{name}.png', full_page=full)

def fill(pg, path, val):
    loc = pg.locator(f'[data-path="{path}"]')
    loc.fill(str(val))

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME)
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, accept_downloads=True)
    pg = ctx.new_page()
    pg.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.goto(BASE); pg.wait_for_selector('.tiles')
    shot(pg, '01-home')

    # Equipment
    pg.click('a[href="#/equipment"]'); pg.wait_for_selector('text=Your equipment profiles')
    shot(pg, '02-equipment')
    pg.click('a[href="#/"]')

    # New test
    pg.click('[data-act="new-test"]'); pg.wait_for_selector('text=Equipment for this test')
    pg.click('[data-act="rec-profile"][data-id="preset-q0967-qm1504"]')
    pg.check('[data-check="equipment.manualsRead"]')
    fill(pg, 'lot', 'Marketplace test lot'); fill(pg, 'price', '60')
    fill(pg, 'seller.name', 'Private Seller')
    shot(pg, '03-new')

    # Identify
    pg.click('text=Next: Identify'); pg.wait_for_selector('#gamma')
    fill(pg, 'panel.manufacturer', 'ExampleSolar'); fill(pg, 'panel.model', 'ES-300M')
    fill(pg, 'panel.serial', 'ES123456789')
    fill(pg, 'panel.pmax', '300'); fill(pg, 'panel.voc', '39.8'); fill(pg, 'panel.vmp', '32.5')
    fill(pg, 'panel.isc', '9.7'); fill(pg, 'panel.imp', '9.23')
    pg.fill('#gamma', '0.4'); pg.click('[data-act="gamma-sign"]')
    fill(pg, 'panel.widthMm', '992'); fill(pg, 'panel.heightMm', '1650')
    shot(pg, '04-identify')

    # Inspect
    pg.click('text=Next: Inspect'); pg.wait_for_selector('.insp')
    for k in ['glass', 'cells', 'encapsulant', 'back', 'frame', 'jbox', 'leads', 'water', 'heat']:
        pg.click(f'[data-seg="inspection.{k}.value"][data-v="pass"]')
    pg.click('[data-seg="inspection.soiling.value"][data-v="concern"]')
    pg.fill('[data-path="inspection.soiling.note"]', 'Bird droppings on lower edge')
    shot(pg, '05-inspect')

    # Measure
    pg.click('text=Next: Measure'); pg.wait_for_selector('text=Tester limit check')
    pg.click('[data-seg="measurement.sky"][data-v="clear"]')
    for c in ['unshaded', 'onePanel', 'coplanar', 'rearProbe']:
        pg.check(f'[data-check="measurement.confirm.{c}"]')
    fill(pg, 'measurement.readings.0.irr', '800'); fill(pg, 'measurement.readings.0.temp', '45'); fill(pg, 'measurement.readings.0.pmax', '220')
    fill(pg, 'measurement.vmp', '30.1'); fill(pg, 'measurement.imp', '7.31'); fill(pg, 'measurement.voc', '37.2'); fill(pg, 'measurement.isc', '7.9')
    fill(pg, 'measurement.readings.1.irr', '805'); fill(pg, 'measurement.readings.1.temp', '45.5'); fill(pg, 'measurement.readings.1.pmax', '221')
    shot(pg, '06-measure')

    # Result
    pg.click('text=Next: Review Result'); pg.wait_for_selector('.hero')
    hero = pg.locator('.hero-top .big').first.inner_text()
    pct = pg.locator('.hero-top .big').nth(1).inner_text()
    pg.click('summary:has-text("Calculation detail")')
    shot(pg, '07-result')

    # Sticker
    pg.click('text=Next: Print Sticker'); pg.wait_for_selector('.sticker')
    shot(pg, '08-sticker')
    with pg.expect_download() as dl:
        pg.click('[data-act="pdf-sticker"]')
    d = dl.value; d.save_as(f'{OUT}/sticker.pdf')

    # Sticker print size check: render print root and export with CSS page size
    pg.evaluate("""() => { window.print = () => {}; }""")
    pg.click('[data-act="print-sticker"]'); pg.wait_for_timeout(200)
    pg.emulate_media(media='print')
    pg.pdf(path=f'{OUT}/sticker-print.pdf', prefer_css_page_size=True, print_background=True)
    pg.emulate_media(media='screen')

    # Report
    pg.click('text=Full test report'); pg.wait_for_selector('#report')
    shot(pg, '09-report')

    # Duplicate + compare
    pg.goto(BASE + '#/saved'); pg.wait_for_selector('.list-item')
    pg.click('[data-act="dup"]'); pg.wait_for_selector('#gamma')
    fill(pg, 'panel.serial', 'ES987654321')
    pg.goto(BASE + '#/compare'); pg.wait_for_selector('h1:has-text("Compare")')
    shot(pg, '10-compare')

    # Unsafe limit check: panel with Voc over 60 V
    pg.goto(BASE); pg.wait_for_selector('.tiles')
    pg.click('[data-act="new-test"]'); pg.wait_for_selector('text=Equipment for this test')
    pg.click('text=Next: Identify'); pg.wait_for_selector('#gamma')
    fill(pg, 'panel.pmax', '450'); fill(pg, 'panel.voc', '65'); fill(pg, 'panel.isc', '11.5')
    pg.click('text=Next: Inspect'); pg.click('text=Next: Measure'); pg.wait_for_selector('text=Do not connect this panel to this tester.')
    blocked = pg.locator('[data-path="measurement.readings.0.pmax"]').count() == 0
    shot(pg, '11-blocked', full=False)

    # Sunlight mode
    pg.goto(BASE); pg.click('#theme-btn'); shot(pg, '12-home-sun', full=False); pg.click('#theme-btn')

    # Offline reload
    ctx.set_offline(True)
    pg.reload(); pg.wait_for_selector('.tiles', timeout=5000)
    offline_ok = 'Offline' in pg.locator('#net-pill').inner_text()
    ctx.set_offline(False)
    b.close()

print(json.dumps({'estimate': hero, 'pct': pct, 'blocked_inputs_hidden': blocked, 'offline_reload': offline_ok, 'errors': errors}, indent=1))
