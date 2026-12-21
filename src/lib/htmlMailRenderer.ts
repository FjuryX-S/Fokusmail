import DOMPurify from 'dompurify';
import {inspectLinkSafety} from './intelligence';

export interface RenderedMailDocument {
  srcDoc: string;
  estimatedHeight: number;
  blockedImages: number;
  dangerousLinksCount: number;
  cautionLinksCount: number;
  hasRichLayout: boolean;
  hasVisibleContent: boolean;
}

const SAFE_IMAGE_DATA_URI = /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[a-z0-9+/=\s]+$/i;

function sanitizeCssBlock(css: string, allowExternalImages: boolean): {css: string; blockedUrls: number} {
  let blockedUrls = 0;
  let out = css
    .replace(/<\/\s*style/gi, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\*[\s\S]*$/g, '')
    .replace(/@import[^;]*;?/gi, '')
    .replace(/expression\s*\([^)]*\)/gi, '')
    .replace(/behavior\s*:[^;"]*;?/gi, '')
    .replace(/-moz-binding\s*:[^;"]*;?/gi, '')
    // Prevent email CSS rules from hiding the entire document body
    .replace(
      /(^|[}\s,])(html|body|\.fm-mail-root)\s*\{([^}]*)\}/gi,
      (_m, prefix: string, selector: string, decls: string) => {
        const safeDecls = decls
          .replace(/display\s*:\s*none\s*(?:!important)?\s*;?/gi, '')
          .replace(/visibility\s*:\s*hidden\s*(?:!important)?\s*;?/gi, '')
          .replace(/opacity\s*:\s*0(?:\.0+)?\s*(?:!important)?\s*;?/gi, '');
        return `${prefix} ${selector} {${safeDecls}}`;
      }
    );

  out = out.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (_m, _q: string, rawTarget: string) => {
    const t = rawTarget.trim();
    if (/^(javascript|vbscript|data:text|file)/i.test(t)) return 'none';
    if (/^https?:\/\//i.test(t)) {
      if (!allowExternalImages) {
        blockedUrls += 1;
        return 'none';
      }
      return `url("${t.replace(/"/g, '%22')}")`;
    }
    if (SAFE_IMAGE_DATA_URI.test(t)) {
      return `url("${t}")`;
    }
    return 'none';
  });

  return {css: out, blockedUrls};
}

/**
 * Normalizes raw/potentially truncated email HTML before DOMPurify parsing:
 * - Removes Outlook MSO-only conditional blocks (XML/VML)
 * - Removes trailing unclosed <style> or <!-- comments that would otherwise swallow the entire body
 * - Extracts closed <style> blocks + <body> inner HTML when a full HTML document is present
 */
function stripTrailingUnclosed(html: string): string {
  let s = html;
  const lowerStyle = s.toLowerCase();
  const lastStyleClose = lowerStyle.lastIndexOf('</style>');
  const styleTail = s.slice(lastStyleClose === -1 ? 0 : lastStyleClose + 8);
  const openStyleRel = styleTail.search(/<style(?=[\s>])/i);
  if (openStyleRel !== -1) {
    s = s.slice(0, (lastStyleClose === -1 ? 0 : lastStyleClose + 8) + openStyleRel);
  }
  const lastCommentClose = s.lastIndexOf('-->');
  const openCommentIdx = s.indexOf('<!--', lastCommentClose === -1 ? 0 : lastCommentClose + 3);
  if (openCommentIdx !== -1) {
    s = s.slice(0, openCommentIdx);
  }
  return s;
}

function normalizeEmailHtmlForSanitize(rawHtml: string): string {
  let s = stripTrailingUnclosed(
    rawHtml.replace(/<!--\[if\s+(?:gte\s+|lte\s+|lt\s+|gt\s+)?mso[^\]]*\][\s\S]*?<!\[endif\]-->/gi, '')
  ).replace(/<title\b[^>]*>[\s\S]*?<\/title>/gi, '');

  const headMatch = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(s);
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)(?:<\/body>|$)/i.exec(s);
  if (bodyMatch) {
    const headStyles = headMatch
      ? (headMatch[1].match(/<style\b[^>]*>[\s\S]*?<\/style>/gi) || []).join('\n')
      : '';
    s = `${headStyles}\n${bodyMatch[1]}`;
  } else if (headMatch) {
    // Head exists without a <body> tag (e.g. severely truncated document)
    const headStyles = (headMatch[1].match(/<style\b[^>]*>[\s\S]*?<\/style>/gi) || []).join('\n');
    const afterHead = s.slice((headMatch.index ?? 0) + headMatch[0].length);
    s = `${headStyles}\n${afterHead}`;
  }

  return s.replace(/<\/?(?:html|head|body)\b[^>]*>/gi, '');
}


const FIXED_PX_WIDTH = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/i;
/** Containers narrower than this (e.g. spacer columns, buttons) keep their fixed width. */
const MIN_FLUID_CONTAINER_PX = 200;

/**
 * Converts fixed pixel widths of layout containers (tables, divs, center) into fluid ones:
 * width: 100% + max-width: <original px>. Newsletter templates that are hard-coded to 600px
 * then shrink to the phone width but keep their designed width on large screens.
 * Pixel min-widths are neutralized, because they are the usual cause of sideways scrolling.
 */
function makeFixedWidthsFluid(container: HTMLElement): void {
  const nodes = Array.from(container.querySelectorAll<HTMLElement>('table, div, center, section, article'));
  for (const el of nodes) {
    const attrW = el.getAttribute('width');
    const styleW = el.style.getPropertyValue('width');
    const raw = styleW || attrW || '';
    const match = FIXED_PX_WIDTH.exec(raw);
    if (match && Number(match[1]) >= MIN_FLUID_CONTAINER_PX) {
      const px = Math.round(Number(match[1]));
      el.removeAttribute('width');
      el.style.setProperty('width', '100%');
      const currentMax = el.style.getPropertyValue('max-width');
      if (!currentMax || (FIXED_PX_WIDTH.exec(currentMax) && Number(FIXED_PX_WIDTH.exec(currentMax)![1]) > px)) {
        el.style.setProperty('max-width', `${px}px`);
      }
    }
    const minW = el.style.getPropertyValue('min-width');
    if (minW && FIXED_PX_WIDTH.test(minW) && Number(FIXED_PX_WIDTH.exec(minW)![1]) > 0) {
      el.style.setProperty('min-width', '0');
    }
  }
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Hardened HTML5 email engine:
 * - Sanitizes untrusted email HTML via DOMPurify with strict tag/attribute allowlists
 * - Blocks tracking pixels & external images via both DOM stripping AND iframe meta CSP
 * - Applies Linkschutz directly to every <a> tag (neutralizes dangerous links, flags caution links)
 * - Wraps output in a zero-script, zero-same-origin, zero-form sandboxed srcDoc document
 */
export function buildSafeMailDocument(
  rawHtml: string,
  options: {allowExternalImages: boolean; isDarkMode: boolean; viewportWidth?: number}
): RenderedMailDocument {
  const {allowExternalImages, isDarkMode} = options;
  // Width of the area the mail is displayed in (used for the height estimate); phone-sized by default
  const viewportWidth = Math.max(240, Math.min(1200, options.viewportWidth ?? 390));

  const normalizedHtml = normalizeEmailHtmlForSanitize(rawHtml);

  // First pass: DOMPurify strips scripts, iframes, objects, forms, event handlers, dangerous URIs
  const cleanFragment = DOMPurify.sanitize(normalizedHtml, {
    RETURN_DOM_FRAGMENT: true,
    WHOLE_DOCUMENT: false,
    FORCE_BODY: true,
    FORBID_TAGS: [
      'script',
      'iframe',
      'frame',
      'frameset',
      'object',
      'embed',
      'applet',
      'form',
      'input',
      'button',
      'select',
      'textarea',
      'base',
      'link',
      'meta',
      'audio',
      'video',
      'source',
      'svg',
      'math',
    ],
    FORBID_ATTR: [
      'onerror',
      'onload',
      'onclick',
      'onmouseover',
      'onfocus',
      'onblur',
      'onchange',
      'onsubmit',
      'formaction',
      'xlink:href',
      'srcdoc',
    ],
    ALLOW_DATA_ATTR: false,
    ADD_TAGS: ['style', 'center', 'font'],
    ADD_ATTR: ['align', 'valign', 'bgcolor', 'border', 'cellpadding', 'cellspacing', 'color', 'face', 'size', 'target', 'rel'],
  });

  const container = document.createElement('div');
  if (cleanFragment) {
    container.appendChild(cleanFragment);
  }

  let blockedImages = 0;
  let dangerousLinksCount = 0;
  let cautionLinksCount = 0;

  // Sanitize inline <style> blocks
  const styleNodes = Array.from(container.querySelectorAll('style'));
  for (const st of styleNodes) {
    const res = sanitizeCssBlock(st.textContent || '', allowExternalImages);
    blockedImages += res.blockedUrls;
    st.textContent = res.css;
  }

  // Sanitize inline style="..." attributes
  const styledNodes = Array.from(container.querySelectorAll('[style]'));
  for (const el of styledNodes) {
    const rawStyle = el.getAttribute('style') || '';
    const res = sanitizeCssBlock(rawStyle, allowExternalImages);
    blockedImages += res.blockedUrls;
    el.setAttribute('style', res.css);
  }

  // Sanitize background attributes on legacy email tables/cells
  const bgNodes = Array.from(container.querySelectorAll('[background]'));
  for (const el of bgNodes) {
    const bg = (el.getAttribute('background') || '').trim();
    if (/^https?:\/\//i.test(bg) && !allowExternalImages) {
      el.removeAttribute('background');
      blockedImages += 1;
    } else if (!SAFE_IMAGE_DATA_URI.test(bg) && !/^https?:\/\//i.test(bg)) {
      el.removeAttribute('background');
    }
  }

  // Privacy-first image & tracking-pixel firewall
  const imgNodes = Array.from(container.querySelectorAll('img'));
  for (const img of imgNodes) {
    img.removeAttribute('srcset');
    const src = (img.getAttribute('src') || '').trim();

    if (SAFE_IMAGE_DATA_URI.test(src)) {
      continue;
    }

    if (/^https?:\/\//i.test(src)) {
      if (!allowExternalImages) {
        img.removeAttribute('src');
        img.setAttribute('data-blocked', '1');
        const alt = (img.getAttribute('alt') || '').trim();
        // Replace blocked 1x1 tracking pixels silently; show subtle frame only for real images with alt
        const w = Number(img.getAttribute('width') || '0');
        const h = Number(img.getAttribute('height') || '0');
        if ((w > 0 && w <= 2) || (h > 0 && h <= 2)) {
          img.remove();
        } else if (!alt) {
          img.remove();
        } else {
          const placeholder = document.createElement('span');
          placeholder.className = 'fm-blocked-img';
          placeholder.textContent = `Bild blockiert: ${alt.slice(0, 48)}`;
          img.replaceWith(placeholder);
        }
        blockedImages += 1;
      } else {
        img.setAttribute('loading', 'lazy');
        img.setAttribute('referrerpolicy', 'no-referrer');
      }
      continue;
    }

    // Strip any cid:, file:, javascript:, or malformed src
    img.remove();
  }

  // Linkschutz: inspect every anchor tag and harden click behavior
  const anchorNodes = Array.from(container.querySelectorAll('a'));
  for (const a of anchorNodes) {
    const href = (a.getAttribute('href') || '').trim();
    if (!href) {
      a.removeAttribute('href');
      continue;
    }
    const visibleText = (a.textContent || '').trim();
    const report = inspectLinkSafety(href, visibleText);

    if (report.isBlockedScheme || report.risk === 'danger') {
      dangerousLinksCount += 1;
      a.removeAttribute('href');
      a.removeAttribute('target');
      a.setAttribute('class', 'fm-link-danger');
      a.setAttribute(
        'title',
        `Blockiert durch Linkschutz: ${report.reasons[0] || report.hostname}`
      );
      const badge = document.createElement('span');
      badge.className = 'fm-link-badge-danger';
      badge.textContent = ' [Blockierter Link]';
      a.appendChild(badge);
      continue;
    }

    if (report.protocol === 'mailto:' || report.protocol === 'tel:') {
      a.setAttribute('href', report.normalizedUrl || href);
      a.removeAttribute('target');
      continue;
    }

    a.setAttribute('href', report.normalizedUrl || href);
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener noreferrer nofollow');

    if (report.risk === 'caution') {
      cautionLinksCount += 1;
      a.setAttribute('class', 'fm-link-caution');
      a.setAttribute(
        'title',
        `Linkschutz-Hinweis (${report.registrableDomain}): ${report.reasons[0] || 'Bitte prüfen'}`
      );
    }
  }

  makeFixedWidthsFluid(container);

  // Detect rich marketing / invoice HTML layout (keep crisp light paper card even in dark mode)
  const tableCount = container.querySelectorAll('table').length;
  const hasExplicitColors = Boolean(
    container.querySelector('[bgcolor], [style*="background"], style')
  );
  const hasRichLayout = tableCount >= 2 || hasExplicitColors;

  // Compute visible text length EXCLUDING <style> CSS text
  const visibilityClone = container.cloneNode(true) as HTMLDivElement;
  for (const st of Array.from(visibilityClone.querySelectorAll('style'))) {
    st.remove();
  }
  const visibleText = (visibilityClone.textContent || '')
    .replace(/[\u200b-\u200f\u034f\ufeff\u00a0]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const visibleTextLen = visibleText.length;

  const brCount = container.querySelectorAll('br').length;
  const pCount = container.querySelectorAll('p, div, li, h1, h2, h3, h4').length;
  const trCount = container.querySelectorAll('tr').length;
  const visibleImgs = allowExternalImages
    ? container.querySelectorAll('img').length
    : container.querySelectorAll('img[src^="data:"]').length;
  const blockedPlaceholders = container.querySelectorAll('.fm-blocked-img').length;
  const hasVisibleContent =
    visibleTextLen > 0 || visibleImgs > 0 || blockedPlaceholders > 0;

  // Narrow screens wrap text onto more lines: estimate characters per line from the display width
  const charsPerLine = Math.max(18, Math.floor((viewportWidth - 24) / 7.4));
  const estimatedRaw =
    160 +
    Math.ceil(visibleTextLen / charsPerLine) * 23 +
    brCount * 14 +
    Math.min(pCount, 150) * 10 +
    Math.min(trCount, 120) * 22 +
    Math.min(visibleImgs, 24) * Math.round(Math.min(160, viewportWidth * 0.4));
  const estimatedHeight = Math.max(260, Math.min(4000, estimatedRaw));

  const useLightPaper = hasRichLayout || !isDarkMode;
  const canvasBg = useLightPaper ? '#ffffff' : '#151c25';
  const canvasText = useLightPaper ? '#1a2433' : '#eaf0f8';
  const linkColor = useLightPaper ? '#1a5f9e' : '#8dc2f7';
  const quoteBorder = useLightPaper ? '#cbd5e1' : '#334155';
  const quoteText = useLightPaper ? '#475569' : '#94a3b8';

  const imgPolicy = allowExternalImages ? 'data: https: http:' : 'data:';
  const csp = `default-src 'none'; img-src ${imgPolicy}; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none';`;

  const sanitizedBodyHtml = container.innerHTML;

  const srcDoc = `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
<meta http-equiv="Content-Security-Policy" content="${escapeHtmlAttr(csp)}" />
<meta name="referrer" content="no-referrer" />
<style>
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: ${canvasBg};
    color: ${canvasText};
    font-family: "DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    font-size: 14.5px;
    line-height: 1.58;
    overflow-x: auto;
    word-break: break-word;
    overflow-wrap: anywhere;
    -webkit-text-size-adjust: 100%;
  }
  .fm-mail-root {
    padding: ${hasRichLayout ? '12px' : '4px 2px'};
    max-width: 100%;
    overflow-x: auto;
  }
  .fm-mail-root table,
  .fm-mail-root div,
  .fm-mail-root center,
  .fm-mail-root section,
  .fm-mail-root article,
  .fm-mail-root blockquote,
  .fm-mail-root pre {
    max-width: 100% !important;
    min-width: 0 !important;
  }
  .fm-mail-root p,
  .fm-mail-root td,
  .fm-mail-root th,
  .fm-mail-root li,
  .fm-mail-root a,
  .fm-mail-root span,
  .fm-mail-root h1,
  .fm-mail-root h2,
  .fm-mail-root h3,
  .fm-mail-root h4 {
    overflow-wrap: anywhere;
    word-break: break-word;
  }
  img {
    max-width: 100% !important;
    height: auto !important;
  }
  @media (max-width: 640px) {
    html, body {
      font-size: 15px;
      line-height: 1.55;
    }
    .fm-mail-root {
      padding: ${hasRichLayout ? '8px' : '4px 2px'};
    }
    .fm-mail-root table {
      table-layout: auto;
    }
    .fm-mail-root td,
    .fm-mail-root th {
      min-width: 0 !important;
    }
    .fm-mail-root img[width],
    .fm-mail-root img[style*="width"] {
      max-width: 100% !important;
      height: auto !important;
    }
  }
  pre, code {
    white-space: pre-wrap;
    word-break: break-word;
    font-family: "JetBrains Mono", ui-monospace, monospace;
    font-size: 12.5px;
  }
  a {
    color: ${linkColor};
    text-decoration-thickness: 1px;
    text-underline-offset: 2px;
  }
  blockquote {
    margin: 10px 0;
    padding: 2px 0 2px 12px;
    border-left: 3px solid ${quoteBorder};
    color: ${quoteText};
  }
  .fm-blocked-img {
    display: inline-block;
    padding: 4px 8px;
    margin: 4px 0;
    border-radius: 6px;
    background: #eef2f6;
    color: #475569;
    font-size: 11.5px;
    border: 1px dashed #cbd5e1;
  }
  .fm-link-caution {
    text-decoration: underline wavy #d97706 !important;
    background: rgba(245, 158, 11, 0.12);
    border-radius: 3px;
    padding: 0 2px;
  }
  .fm-link-danger {
    color: #b91c1c !important;
    background: rgba(225, 29, 72, 0.12);
    border: 1px dashed rgba(190, 18, 60, 0.45);
    border-radius: 4px;
    padding: 0 4px;
    cursor: not-allowed;
    text-decoration: line-through;
  }
  .fm-link-badge-danger {
    font-size: 10.5px;
    font-weight: 700;
    color: #be123c;
    text-decoration: none;
    display: inline-block;
  }
</style>
</head>
<body>
  <div class="fm-mail-root">${sanitizedBodyHtml}</div>
</body>
</html>`;

  return {
    srcDoc,
    estimatedHeight,
    blockedImages,
    dangerousLinksCount,
    cautionLinksCount,
    hasRichLayout,
    hasVisibleContent,
  };
}
