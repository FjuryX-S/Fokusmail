// @vitest-environment jsdom
import {describe, expect, it} from 'vitest';
import {buildSafeMailDocument} from '../htmlMailRenderer';

type RenderOpts = Parameters<typeof buildSafeMailDocument>[1];
const light: RenderOpts = {allowExternalImages: false, isDarkMode: false};
const render = (html: string, opts: RenderOpts = light) => buildSafeMailDocument(html, opts);
const bodyOf = (srcDoc: string) => /<div class="fm-mail-root">([\s\S]*)<\/div>\s*<\/body>/.exec(srcDoc)?.[1] ?? '';

describe('buildSafeMailDocument: Sicherheit', () => {
  it.each([
    ['<script>alert(1)</script><p>Text</p>', 'script'],
    ['<iframe src="https://evil.example.com"></iframe><p>Text</p>', 'iframe'],
    ['<object data="x"></object><p>Text</p>', 'object'],
    ['<embed src="x"><p>Text</p>', 'embed'],
    ['<form action="https://evil.example.com"><input name="a"></form><p>Text</p>', 'form'],
    ['<p>Text</p><input type="password">', 'input'],
    ['<p>Text</p><button>Klick</button>', 'button'],
    ['<p>Text</p><svg><circle r="5"></circle></svg>', 'svg'],
    ['<p>Text</p><video src="x"></video>', 'video'],
    ['<p>Text</p><base href="https://evil.example.com/">', 'base'],
  ])('entfernt <%#> (%s)', (html, tag) => {
    const body = bodyOf(render(html).srcDoc);
    expect(body).not.toMatch(new RegExp(`<${tag}\\b`, 'i'));
  });

  it('entfernt Event-Handler', () => {
    const body = bodyOf(render('<p onclick="x()" onmouseover="y()">Hi</p>').srcDoc);
    expect(body).not.toMatch(/onclick|onmouseover/i);
    expect(body).toContain('Hi');
  });

  it('setzt eine strenge Content-Security-Policy', () => {
    const {srcDoc} = render('<p>Hi</p>');
    expect(srcDoc).toContain("default-src 'none'");
    expect(srcDoc).toContain("script-src 'none'");
    expect(srcDoc).toContain("connect-src 'none'");
    expect(srcDoc).toContain("frame-src 'none'");
    expect(srcDoc).toContain("object-src 'none'");
    expect(srcDoc).toContain("media-src 'none'");
    expect(srcDoc).toContain("img-src data:;");
    expect(srcDoc).toContain("form-action 'none'");
    expect(srcDoc).toContain('no-referrer');
  });

  it('erlaubt externe Bilder in der CSP nur auf Wunsch (nur HTTPS)', () => {
    const on = render('<p>Hi</p>', {allowExternalImages: true, isDarkMode: false}).srcDoc;
    expect(on).toContain('img-src data: https:;');
    expect(on).not.toContain('img-src data: https: http:');
  });

  it('schreibt keine Skripte in das Dokument', () => {
    expect(render('<script>alert(1)</script>').srcDoc).not.toMatch(/<script/i);
  });
});

describe('buildSafeMailDocument: Bilder', () => {
  it('blockiert externe Bilder und ersetzt sie mit Alt-Text durch einen Platzhalter', () => {
    const r = render('<p>x</p><img src="https://t.example.com/a.png" alt="Logo der Firma">');
    expect(r.blockedImages).toBe(1);
    expect(r.srcDoc).toContain('fm-blocked-img');
    expect(r.srcDoc).toContain('Bild blockiert: Logo der Firma');
    expect(bodyOf(r.srcDoc)).not.toContain('https://t.example.com');
  });

  it('entfernt Tracking-Pixel stillschweigend (1x1)', () => {
    const r = render('<p>x</p><img src="https://t.example.com/p.gif" width="1" height="1" alt="px">');
    expect(r.blockedImages).toBe(1);
    expect(r.srcDoc).not.toContain('Bild blockiert');
    expect(bodyOf(r.srcDoc)).not.toContain('<img');
  });

  it('entfernt blockierte Bilder ohne Alt-Text', () => {
    const r = render('<p>x</p><img src="https://t.example.com/a.png">');
    expect(r.blockedImages).toBe(1);
    expect(bodyOf(r.srcDoc)).not.toContain('<img');
  });

  it('kürzt sehr lange Alt-Texte', () => {
    const r = render(`<img src="https://t.example.com/a.png" alt="${'a'.repeat(100)}">`);
    expect(r.srcDoc).toContain(`Bild blockiert: ${'a'.repeat(48)}<`);
  });

  it('erlaubt externe Bilder, wenn eingeschaltet, mit no-referrer und lazy loading', () => {
    const r = render('<img src="https://t.example.com/a.png" alt="x">', {allowExternalImages: true, isDarkMode: false});
    expect(r.blockedImages).toBe(0);
    const body = bodyOf(r.srcDoc);
    expect(body).toContain('https://t.example.com/a.png');
    expect(body).toContain('referrerpolicy="no-referrer"');
    expect(body).toContain('loading="lazy"');
  });

  it('behält eingebettete data:-Bilder', () => {
    const r = render('<img src="data:image/png;base64,AAAA" alt="x">');
    expect(bodyOf(r.srcDoc)).toContain('data:image/png;base64,AAAA');
    expect(r.blockedImages).toBe(0);
    expect(r.hasVisibleContent).toBe(true);
  });

  it.each(['cid:abc123', 'file:///etc/passwd', 'ftp://x/y.png', 'javascript:alert(1)', ''])(
    'entfernt Bild mit Quelle %j',
    (src) => {
      expect(bodyOf(render(`<p>x</p><img src="${src}">`).srcDoc)).not.toContain('<img');
    }
  );

  it('entfernt srcset', () => {
    const r = render('<img src="data:image/png;base64,AAAA" srcset="https://t.example.com/a.png 2x">');
    expect(bodyOf(r.srcDoc)).not.toContain('srcset');
  });
});

describe('buildSafeMailDocument: CSS', () => {
  it('blockiert externe Bilder in CSS url()', () => {
    const r = render('<div style="background-image:url(https://t.example.com/bg.png)">x</div>');
    expect(r.blockedImages).toBe(1);
    expect(bodyOf(r.srcDoc)).not.toContain('https://t.example.com');
  });

  it('erlaubt externe CSS-Bilder auf Wunsch', () => {
    const r = render('<div style="background-image:url(https://t.example.com/bg.png)">x</div>', {
      allowExternalImages: true,
      isDarkMode: false,
    });
    expect(r.blockedImages).toBe(0);
    expect(bodyOf(r.srcDoc)).toContain('https://t.example.com/bg.png');
  });

  it.each([
    'url(javascript:alert(1))',
    'url(data:text/html,x)',
    'url(file:///x)',
    'url(relative/path.png)',
  ])('neutralisiert %s', (u) => {
    const body = bodyOf(render(`<div style="background:${u}">x</div>`).srcDoc);
    expect(body).not.toMatch(/javascript|data:text|file:|relative\/path/i);
  });

  it('entfernt @import, expression() und behavior', () => {
    const css = '@import url(https://evil.example.com/x.css); p{width:expression(alert(1));behavior:url(x.htc);color:red}';
    const body = bodyOf(render(`<style>${css}</style><p>x</p>`).srcDoc);
    expect(body).not.toMatch(/@import|expression\(|behavior/i);
    expect(body).toContain('color:red');
  });

  it('verhindert, dass E-Mail-CSS den ganzen Text versteckt', () => {
    const body = bodyOf(render('<style>body{display:none !important;visibility:hidden;opacity:0;color:red}</style><p>x</p>').srcDoc);
    expect(body).not.toMatch(/display\s*:\s*none/i);
    expect(body).not.toMatch(/visibility\s*:\s*hidden/i);
    expect(body).not.toMatch(/opacity\s*:\s*0/i);
    expect(body).toContain('color:red');
  });

  it('zählt blockierte Bilder in <style>-Blöcken', () => {
    const r = render('<style>.a{background:url("https://t.example.com/a.png")}</style><p class="a">x</p>');
    expect(r.blockedImages).toBe(1);
  });

  it('behält sichere data:-Bilder in CSS', () => {
    const body = bodyOf(render('<div style="background:url(data:image/png;base64,AAAA)">x</div>').srcDoc);
    expect(body).toContain('data:image/png;base64,AAAA');
  });

  it('entfernt Hintergrundbilder aus background-Attributen', () => {
    const r = render('<table background="https://t.example.com/bg.png"><tr><td>x</td></tr></table>');
    expect(r.blockedImages).toBe(1);
    expect(bodyOf(r.srcDoc)).not.toContain('background=');
  });

  it('entfernt relative background-Attribute ohne Zählung', () => {
    const r = render('<table background="bg.png"><tr><td>x</td></tr></table>');
    expect(r.blockedImages).toBe(0);
    expect(bodyOf(r.srcDoc)).not.toContain('background=');
  });
});

describe('buildSafeMailDocument: Linkschutz', () => {
  it('schreibt harmlose Links um (target, rel)', () => {
    const body = bodyOf(render('<a href="https://www.example.com/x">Mehr</a>').srcDoc);
    expect(body).toContain('target="_blank"');
    expect(body).toContain('noopener noreferrer nofollow');
    expect(body).not.toContain('fm-link');
  });

  it('blockiert gefährliche Links und entfernt href', () => {
    const r = render('<a href="https://evil-example.com/x">https://www.sparkasse.de</a>');
    expect(r.dangerousLinksCount).toBe(1);
    const body = bodyOf(r.srcDoc);
    expect(body).not.toContain('href=');
    expect(body).toContain('fm-link-danger');
    expect(body).toContain('[Blockierter Link]');
    expect(body).toContain('Blockiert durch Linkschutz');
  });

  it('blockiert javascript:-Links (werden schon beim Säubern entfernt oder blockiert)', () => {
    const body = bodyOf(render('<a href="javascript:alert(1)">klick</a>').srcDoc);
    expect(body).not.toMatch(/href="javascript/i);
  });

  it('markiert Vorsicht-Links', () => {
    const r = render('<a href="http://www.example.com/x">Mehr</a>');
    expect(r.cautionLinksCount).toBe(1);
    expect(bodyOf(r.srcDoc)).toContain('fm-link-caution');
  });

  it('lässt mailto und tel ohne target', () => {
    const body = bodyOf(render('<a href="mailto:a@example.com">Mail</a>').srcDoc);
    expect(body).toContain('href="mailto:a@example.com"');
    expect(body).not.toContain('target=');
  });

  it('entfernt leere href-Attribute', () => {
    expect(bodyOf(render('<a href="  ">x</a>').srcDoc)).not.toContain('href=');
  });
});

describe('buildSafeMailDocument: Normalisierung und Ergebnisfelder', () => {
  it('nimmt aus kompletten HTML-Dokumenten Body und Styles', () => {
    const html = '<html><head><title>T</title><style>p{color:blue}</style></head><body><p>Inhalt</p></body></html>';
    const body = bodyOf(render(html).srcDoc);
    expect(body).toContain('Inhalt');
    expect(body).toContain('color:blue');
    expect(body).not.toContain('<title');
  });

  it('entfernt Outlook-MSO-Blöcke', () => {
    const html = '<p>Sichtbar</p><!--[if mso]><table><tr><td>Nur Outlook</td></tr></table><![endif]-->';
    const body = bodyOf(render(html).srcDoc);
    expect(body).toContain('Sichtbar');
    expect(body).not.toContain('Nur Outlook');
  });

  it('schneidet abgeschnittene <style>- und Kommentar-Reste ab', () => {
    expect(bodyOf(render('<p>Anfang</p><style>p{color:red').srcDoc)).toContain('Anfang');
    expect(bodyOf(render('<p>Anfang</p><!-- unfertig').srcDoc)).toContain('Anfang');
  });

  it('verarbeitet Head ohne Body', () => {
    const body = bodyOf(render('<head><style>p{color:blue}</style></head><p>Rest</p>').srcDoc);
    expect(body).toContain('Rest');
  });

  it('leere Eingabe hat keinen sichtbaren Inhalt', () => {
    const r = render('');
    expect(r.hasVisibleContent).toBe(false);
    expect(r.estimatedHeight).toBe(260);
    expect(r.blockedImages).toBe(0);
  });

  it('Zero-Width-Zeichen und &nbsp; zählen nicht als sichtbar', () => {
    expect(render('<p>\u200b\u00a0 \ufeff</p>').hasVisibleContent).toBe(false);
  });

  it('nur CSS ist kein sichtbarer Inhalt', () => {
    expect(render('<style>p{color:red}</style>').hasVisibleContent).toBe(false);
  });

  it('blockierter Platzhalter zählt als Inhalt', () => {
    expect(render('<img src="https://t.example.com/a.png" alt="Foto">').hasVisibleContent).toBe(true);
  });

  it('erkennt reiche Layouts (Tabellen, Farben)', () => {
    expect(render('<table></table><table></table>').hasRichLayout).toBe(true);
    expect(render('<p bgcolor="#fff">x</p>').hasRichLayout).toBe(true);
    expect(render('<p>x</p>').hasRichLayout).toBe(false);
  });

  it('begrenzt die geschätzte Höhe auf 260 bis 4000', () => {
    expect(render('<p>kurz</p>').estimatedHeight).toBe(260);
    const huge = render('<p>' + 'wort '.repeat(20000) + '</p>' + '<br>'.repeat(500));
    expect(huge.estimatedHeight).toBe(4000);
  });

  it('schätzt auf schmalen Bildschirmen mehr Höhe als auf breiten', () => {
    const text = `<p>${'Ein Satz mit mehreren Wörtern. '.repeat(120)}</p>`;
    const narrow = render(text, {...light, viewportWidth: 320}).estimatedHeight;
    const wide = render(text, {...light, viewportWidth: 720}).estimatedHeight;
    expect(narrow).toBeGreaterThan(wide);
  });

  it('begrenzt die übergebene Breite auf einen sinnvollen Bereich', () => {
    const text = `<p>${'wort '.repeat(400)}</p>`;
    expect(render(text, {...light, viewportWidth: 10}).estimatedHeight).toBe(
      render(text, {...light, viewportWidth: 240}).estimatedHeight
    );
    expect(render(text, {...light, viewportWidth: 99999}).estimatedHeight).toBe(
      render(text, {...light, viewportWidth: 1200}).estimatedHeight
    );
  });

  it('Dark Mode: dunkler Hintergrund bei einfachen Mails, helles Papier bei reichem Layout', () => {
    expect(render('<p>x</p>', {allowExternalImages: false, isDarkMode: true}).srcDoc).toContain('#151c25');
    expect(render('<p>x</p>', light).srcDoc).toContain('#ffffff');
    const rich = render('<table></table><table></table>', {allowExternalImages: false, isDarkMode: true});
    expect(rich.srcDoc).toContain('background: #ffffff');
  });

  it('liefert ein vollständiges HTML-Dokument', () => {
    const {srcDoc} = render('<p>x</p>');
    expect(srcDoc.startsWith('<!doctype html>')).toBe(true);
    expect(srcDoc).toContain('<div class="fm-mail-root">');
  });
});

describe('buildSafeMailDocument: mobile Skalierung', () => {
  const root = (html: string) => {
    const div = document.createElement('div');
    div.innerHTML = bodyOf(render(html).srcDoc);
    return div;
  };

  it('macht feste Tabellenbreiten (width-Attribut) flüssig und merkt sich die Maximalbreite', () => {
    const t = root('<table width="600"><tr><td>x</td></tr></table>').querySelector('table')!;
    expect(t.getAttribute('width')).toBeNull();
    expect(t.style.width).toBe('100%');
    expect(t.style.maxWidth).toBe('600px');
  });

  it('erkennt feste Breite in CSS (600px)', () => {
    const d = root('<div style="width:600px">x</div>').querySelector('div')!;
    expect(d.style.width).toBe('100%');
    expect(d.style.maxWidth).toBe('600px');
  });

  it.each(['600', '600px', ' 600 '])('erkennt feste Breite im width-Attribut %j', (w) => {
    const d = root(`<div width="${w}">x</div>`).querySelector('div')!;
    expect(d.style.width).toBe('100%');
    expect(d.style.maxWidth).toBe('600px');
  });

  it('behält eine kleinere vorhandene max-width', () => {
    const d = root('<div style="width:600px;max-width:480px">x</div>').querySelector('div')!;
    expect(d.style.maxWidth).toBe('480px');
  });

  it('verkleinert eine größere vorhandene max-width auf die feste Breite', () => {
    const d = root('<div style="width:500px;max-width:900px">x</div>').querySelector('div')!;
    expect(d.style.maxWidth).toBe('500px');
  });

  it('lässt kleine Container (Abstandhalter, Buttons) unverändert', () => {
    const t = root('<table width="120"><tr><td>x</td></tr></table>').querySelector('table')!;
    expect(t.getAttribute('width')).toBe('120');
    expect(t.style.width).toBe('');
  });

  it('lässt Prozentbreiten unverändert', () => {
    const t = root('<table width="80%"><tr><td>x</td></tr></table>').querySelector('table')!;
    expect(t.getAttribute('width')).toBe('80%');
  });

  it('setzt feste min-width auf 0', () => {
    const d = root('<div style="min-width:600px">x</div>').querySelector('div')!;
    expect(d.style.minWidth).toBe('0px');
  });

  it('lässt min-width: 0 und Prozentwerte in Ruhe', () => {
    const d = root('<div style="min-width:50%">x</div>').querySelector('div')!;
    expect(d.style.minWidth).toBe('50%');
  });

  it('Zellen (td) behalten ihre Breite, damit Spalten erhalten bleiben', () => {
    const td = root('<table><tr><td width="300">a</td><td width="300">b</td></tr></table>').querySelector('td')!;
    expect(td.getAttribute('width')).toBe('300');
  });

  it('enthält Mobil-CSS gegen Seitwärts-Scrollen', () => {
    const {srcDoc} = render('<p>x</p>');
    expect(srcDoc).toContain('@media (max-width: 640px)');
    expect(srcDoc).toContain('overflow-wrap: anywhere');
    expect(srcDoc).toMatch(/\.fm-mail-root table[\s\S]*max-width: 100% !important/);
    expect(srcDoc).toContain('width=device-width, initial-scale=1.0');
  });

  it('Bilder bleiben auf Containerbreite begrenzt', () => {
    expect(render('<img src="data:image/png;base64,AAAA" width="900">').srcDoc).toMatch(
      /img \{\s*max-width: 100% !important;\s*height: auto !important;/
    );
  });
});

describe('buildSafeMailDocument: Proportionsskalierung (DHL, Amazon & Co.)', () => {
  const fitOpts: RenderOpts = {allowExternalImages: false, isDarkMode: false, scaleMode: 'fit'};
  const rootFit = (html: string) => {
    const div = document.createElement('div');
    div.innerHTML = bodyOf(render(html, fitOpts).srcDoc);
    return div;
  };

  it('erhält feste Tabellenbreiten im fit-Modus für saubere Proportionsskalierung', () => {
    const html = '<table width="640"><tr><td width="200">Angekündigt</td><td width="220">Sortiert</td><td width="220">Zugestellt</td></tr></table>';
    const r = render(html, fitOpts);
    expect(r.naturalWidthHint).toBe(640);
    expect(r.hasResponsiveMediaQuery).toBe(false);
    const t = rootFit(html).querySelector('table')!;
    expect(t.getAttribute('width')).toBe('640');
    expect(t.style.width).toBe('');
  });

  it('erkennt summierte Spaltenbreiten auch bei width="100%"-Tabellen', () => {
    const html = '<table width="100%"><tr><td width="180">Artikel</td><td width="180">Menge</td><td width="180">Preis</td></tr></table>';
    const r = render(html, fitOpts);
    expect(r.naturalWidthHint).toBe(540);
  });

  it('erkennt echte feste Breiten in <style>-Blöcken und ignoriert border-width', () => {
    const dhl = '<style>.wrapper{width:620px;border-width:1px;}</style><table class="wrapper"><tr><td>Sendung</td></tr></table>';
    expect(render(dhl, fitOpts).naturalWidthHint).toBe(620);
    const borderOnly = '<style>.box{border-width:480px;}</style><p>x</p>';
    expect(render(borderOnly, fitOpts).naturalWidthHint).toBe(0);
  });

  it('erkennt responsive @media-Regeln für Mobilgeräte', () => {
    const resp = '<style>@media only screen and (max-width: 600px){.col{display:block !important;width:100% !important;}}</style><table width="600"><tr><td class="col">A</td></tr></table>';
    const r = render(resp, fitOpts);
    expect(r.hasResponsiveMediaQuery).toBe(true);
    expect(r.naturalWidthHint).toBe(600);
  });

  it('gibt für einfache Textmails keinen Breiten-Hint zurück', () => {
    const r = render('<p>Hallo Welt</p>', fitOpts);
    expect(r.naturalWidthHint).toBe(0);
    expect(r.hasResponsiveMediaQuery).toBe(false);
  });

  it('nutzt hohe CSS-Spezifität gegen !important-Regeln aus E-Mail-Stylesheets', () => {
    const {srcDoc} = render('<style>img{height:300px !important;}</style><img src="data:image/png;base64,AAAA" width="600" height="300">', fitOpts);
    expect(srcDoc).toContain('html:root body div.fm-mail-root img');
    expect(srcDoc).toContain('overflow-wrap: break-word;');
    expect(srcDoc).toContain('word-break: normal;');
    expect(srcDoc).not.toMatch(/<script/i);
  });

  it('entfernt overflow:hidden auf html/body/root aus E-Mail-CSS', () => {
    const body = bodyOf(render('<style>body{overflow:hidden !important;overflow-x:hidden;color:green}</style><p>x</p>', fitOpts).srcDoc);
    expect(body).not.toMatch(/overflow(?:-[xy])?\s*:\s*hidden/i);
    expect(body).toContain('color:green');
  });

  it('hält im fit-Modus alle Sicherheits- und Datenschutzregeln ein', () => {
    const r = render(
      '<table width="600"><tr><td><script>alert(1)</script><img src="https://tracker.example.com/px.gif" alt="Banner"><a href="https://evil-example.com/phish">https://www.dhl.de</a></td></tr></table>',
      fitOpts
    );
    expect(r.blockedImages).toBe(1);
    expect(r.dangerousLinksCount).toBe(1);
    expect(r.srcDoc).not.toMatch(/<script/i);
    expect(r.srcDoc).toContain("default-src 'none'");
    expect(r.srcDoc).toContain("img-src data:;");
  });
});

