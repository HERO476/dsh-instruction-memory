/**
 * dsh-instruction-memory — Client half.
 *
 * Hand-authored in the browser module-loader format the web shell expects
 * (`window.__ModuleLoader__.load` + `require`), so the package needs no build
 * step. Contributes one settings page; all data lives host-side and is reached
 * through the same-origin route the Host half registers.
 *
 * UI copy is bilingual (zh/en). When the host ships the official locale
 * service (`ctx.locale`, from @deepseek-ai/dsh-client-locale) the panel
 * follows the user's Language preference live; otherwise the built-in
 * dictionaries pick the browser's language (zh by default).
 */
window.__ModuleLoader__.load({
  id: 'dsh-instruction-memory',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports

    const React = require('react')
    const h = React.createElement

    /**
     * F19: the route path RESOLVED against the page, not assumed to be at root.
     *
     * `/instruction-memory/api` is correct only when the GUI is served from `/`.
     * Behind a reverse proxy that mounts the app under a prefix (`/ui/`) the
     * browser posts to the proxy root instead, and every request 404s even
     * though the panel rendered. The harness itself resolves its own client
     * paths the same way (`new URL(path.slice(1), document.baseURI)`), so this
     * follows the page wherever it is served from.
     *
     * Computed per call, not once at load: a test harness (or a page that
     * rewrites `<base>`) can establish the base after this module evaluates.
     *
     * @param {string} [suffix] query string to append, e.g. `?lite=1`.
     * @returns {string} absolute or root-relative URL for the route.
     */
    const apiEndpoint = (suffix) => {
      const tail = typeof suffix === 'string' ? suffix : ''
      const path = 'instruction-memory/api'
      if (typeof document === 'undefined' || typeof document.baseURI !== 'string' || document.baseURI === '') {
        return '/' + path + tail
      }
      try {
        const base = new URL(document.baseURI)
        // A base of `https://host/ui` (no trailing slash) would otherwise
        // resolve against `/` — `ui` is the mount point itself, so treat it as
        // the directory the app lives in.
        if (!base.pathname.endsWith('/')) base.pathname += '/'
        const url = new URL(path, base)
        return url.pathname + url.search + tail
      } catch {
        return '/' + path + tail
      }
    }

    // The Host bounds one delivery at 60 s (lib/mailer.js SMTP_TOTAL_TIMEOUT_MS).
    // Waiting longer than the generic 15 s keeps the panel honest: aborting while
    // the Host is still delivering would tell the user "timed out" for a mail
    // that then arrives, and the obvious retry would send a second copy.
    const FEEDBACK_SEND_TIMEOUT_MS = 90000

    // Feedback form: the kinds are a closed set shared with the Host (see
    // lib/mailer.js); the ceilings repeat the Host defaults so an older Host
    // that does not publish limits.maxFeedback* still renders a safe form.
    const FEEDBACK_TYPES = ['bug', 'suggestion', 'other']
    const FEEDBACK_DEFAULTS = Object.freeze({ maxTitle: 120, maxBody: 4000, maxContact: 200 })

    const CSS = `
.im-root { display:flex; flex-direction:column; gap:16px; padding:6px 2px 56px; max-width:860px;
  color:var(--dsw-alias-label-primary,#1f2329); font-size:13px; line-height:1.6;
  /* Android WebView honours the system text zoom unless this is pinned: at
     150% the fixed-px cards reflow into unreadable ribbons. */
  -webkit-text-size-adjust:100%; text-size-adjust:100%; }
.im-h { margin:0; font-size:14px; font-weight:600; }
.im-sub { margin:3px 0 0; font-size:12px; color:var(--dsw-alias-label-secondary,#8a9099); }
.im-card { display:flex; flex-direction:column; gap:11px; padding:15px; border-radius:12px;
  border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1)); background:var(--dsw-alias-bg-layer-1,#fff); }
.im-row { display:flex; align-items:center; justify-content:space-between; gap:12px; }
.im-row-wrap { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.im-grid2 { display:grid; grid-template-columns:1fr 1fr; gap:10px; }
/* The desktop shell is routinely dragged narrow: below this width the two
   columns squeeze labels and placeholders into three-word lines. One column
   keeps the form readable; the batch tag field already wraps, it just needs
   its 160px floor lifted so it does not overflow. */
@media (max-width:560px) {
  .im-grid2 { grid-template-columns:1fr; }
  .im-batch-tags .im-input { flex:1 1 100%; min-width:0; }
  /* 1.7.2: the master row is the one row that cannot stay left/right on a
     narrow settings dialog. At 390px the right column was squeezed to ~50px,
     which broke "暂停注入…" into a vertical stack of single characters and
     wrapped "总开关". Stack the two halves and left-align the controls. */
  .im-master-row { flex-wrap:wrap; }
  .im-master-row .im-master-col { flex:1 1 100%; align-items:flex-start; }
  .im-master-row .im-pause-row,
  .im-master-row .im-pause-bar { justify-content:flex-start; }
}
.im-spacer { flex:1; }
.im-btn { border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.18)); background:var(--dsw-alias-bg-layer-1,#fff);
  color:inherit; border-radius:8px; padding:5px 12px; font-size:12px; font-family:inherit; cursor:pointer; white-space:nowrap; }
.im-btn:hover:not(:disabled) { background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.05)); }
.im-btn:disabled { opacity:.5; cursor:not-allowed; }
/* --dsw-alias-brand-primary is the theme's contrast surface, not a brand
   blue: it resolves near-black (#0f1115) in the light theme and near-white
   in the dark theme. Hard-coding a white label on top of it painted every
   primary button white-on-white in the dark theme. The readable foreground
   is the paired token, which flips with the theme. */
.im-btn-primary { background:var(--dsw-alias-brand-primary,#3b6cff); border-color:transparent;
  color:var(--dsw-alias-label-primary-foreground,#fff); }
/* .im-btn:hover is more specific than .im-btn-primary, so it used to win
   the background on hover while the label kept the primary foreground. */
.im-btn-primary:hover:not(:disabled) {
  background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary,#3b6cff));
  color:var(--dsw-alias-label-primary-foreground,#fff); }
/* error-primary (#ec1313 in the light theme) reaches only 4.4976:1 on the
   white card - under WCAG AA 4.5:1 by a hair. Mix it with the theme's own
   primary ink (near-black in light, near-white in dark) so error text clears
   AA in both themes, exactly like the warning ink above. */
.im-btn-danger { color:color-mix(in srgb, var(--dsw-alias-state-error-primary,#ec1313) 80%, var(--dsw-alias-label-primary,#0f1115)); }
.im-btn-danger:hover:not(:disabled) { color:color-mix(in srgb, var(--dsw-alias-state-error-primary,#ec1313) 80%, var(--dsw-alias-label-primary,#0f1115)); }
.im-input, .im-textarea, .im-select { width:100%; box-sizing:border-box; border-radius:8px; padding:7px 10px;
  border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.18)); background:var(--dsw-alias-bg-base,#fff);
  color:inherit; font-size:13px; font-family:inherit; line-height:1.55; }
.im-textarea { resize:vertical; min-height:92px; }
.im-input:focus, .im-textarea:focus, .im-select:focus { outline:none; border-color:var(--dsw-alias-brand-primary,#3b6cff); }
.im-label { display:block; margin-bottom:5px; font-size:12px; color:var(--dsw-alias-label-secondary,#8a9099); }
.im-list { display:flex; flex-direction:column; gap:8px; }
.im-item { display:flex; flex-direction:column; gap:6px; padding:12px 14px; border-radius:10px;
  border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1)); background:var(--dsw-alias-bg-layer-1,#fff); }
.im-item-off { opacity:.5; }
.im-item-head { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.im-title { font-size:13px; font-weight:600; }
.im-body { font-size:12px; color:var(--dsw-alias-label-secondary,#6b7280);
  white-space:pre-wrap; word-break:break-word; max-height:96px; overflow:hidden; }
.im-tag { padding:1px 8px; border-radius:999px; font-size:11px; white-space:nowrap;
  border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.14)); color:var(--dsw-alias-label-secondary,#6b7280); }
.im-tag-always { color:var(--dsw-alias-brand-primary,#3b6cff); border-color:currentColor; }
.im-tag-auto { color:var(--dsw-alias-state-success-primary,#18a058); border-color:currentColor; }
/* warn-primary is the vivid accent (#f59e0b), which only clears ~2:1 as text
   on a light surface. warn-label is the token meant for words, but in the
   current theme it is amber-600 (#dd8629): 2.79:1 on the white card and only
   2.67:1 on the light layer. 1.7.2 therefore mixes it with the theme's own
   primary ink instead of hard-coding a darker amber:
     light: 55% #dd8629 + 45% #0f1115 = rgb(128,81,32) -> 6.71:1 on #ffffff (Chromium)
     dark : 55% #dd8629 + 45% #f9fafb = rgb(234,186,136) -> 8.88:1 on #232324 (Chromium)
   label-primary flips with the theme, so one declaration covers both. */
.im-tag-high { color:color-mix(in srgb, var(--dsw-alias-state-warn-label,#dd8629) 55%, var(--dsw-alias-label-primary,#0f1115)); border-color:currentColor; }
.im-tag-off { color:color-mix(in srgb, var(--dsw-alias-state-warn-label,#dd8629) 55%, var(--dsw-alias-label-primary,#0f1115)); border-color:currentColor; }
.im-tag-cut { color:color-mix(in srgb, var(--dsw-alias-state-error-primary,#ec1313) 80%, var(--dsw-alias-label-primary,#0f1115)); border-color:currentColor; }
.im-meter { height:6px; border-radius:999px; overflow:hidden;
  background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.08)); }
.im-meter-fill { height:100%; border-radius:999px; background:var(--dsw-alias-brand-primary,#3b6cff); }
.im-meter-fill-warn { background:var(--dsw-alias-state-warn-primary,#d97706); }
.im-entry-tags { display:flex; flex-wrap:wrap; gap:4px; }
.im-chip { display:inline-flex; align-items:center; gap:3px; padding:1px 4px 1px 9px; border-radius:999px; font-size:11px;
  border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.14)); color:var(--dsw-alias-label-secondary,#6b7280);
  background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.03)); white-space:nowrap; }
.im-chip-x { border:none; background:transparent; color:inherit; cursor:pointer; font-size:13px; line-height:1;
  padding:0 5px; border-radius:999px; }
.im-chip-x:hover:not(:disabled) { background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.08)); }
.im-filter-row { display:flex; flex-direction:column; gap:7px; }
.im-filter-chips { display:flex; flex-wrap:wrap; gap:6px; }
.im-filter-chip { border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.18)); background:var(--dsw-alias-bg-layer-1,#fff);
  color:inherit; border-radius:999px; padding:2px 11px; font-size:11.5px; font-family:inherit; cursor:pointer; }
.im-filter-chip-on { background:var(--dsw-alias-brand-primary,#3b6cff); border-color:transparent;
  color:var(--dsw-alias-label-primary-foreground,#fff); }
.im-filter-selects { display:flex; flex-wrap:wrap; gap:12px; }
.im-fselect { display:flex; align-items:center; gap:6px; font-size:12px; color:var(--dsw-alias-label-secondary,#8a9099);
  white-space:nowrap; flex:0 0 auto; }
/* .im-select is width:100% for the full-width form fields, but inside this
   flex label that percentage gave the label a shrink-to-fit width chosen by
   the select itself: with any entry in the list, 生效方式 / 状态 / 排序 broke
   into two lines each (measured 38px-high labels at 1440px) and the row looked
   like a vertical stack on a 390px screen. The select takes its natural width
   here and the label never wraps; .im-filter-selects already wraps whole
   labels onto the next line when the row runs out of room. */
.im-fselect .im-select-sm { width:auto; flex:0 0 auto; }
.im-select-sm { padding:3px 6px; font-size:12px; border-radius:7px; border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.18));
  background:var(--dsw-alias-bg-base,#fff); color:inherit; }
.im-batch-bar { display:flex; align-items:center; gap:8px; flex-wrap:wrap; padding:10px 12px; border-radius:10px;
  border:1px solid var(--dsw-alias-state-warn-primary,#d97706);
  background:color-mix(in srgb, var(--dsw-alias-state-warn-primary,#d97706) 8%, transparent); }
.im-batch-check { width:15px; height:15px; margin:0; cursor:pointer; accent-color:var(--dsw-alias-brand-primary,#3b6cff); }
.im-batch-tags { display:flex; align-items:center; gap:8px; flex-wrap:wrap; padding:8px 12px; border-radius:10px;
  border:1px dashed var(--dsw-alias-state-warn-primary,#d97706);
  background:color-mix(in srgb, var(--dsw-alias-state-warn-primary,#d97706) 5%, transparent); }
.im-batch-tags .im-input { flex:1; min-width:160px; width:auto; }
.im-profiles { border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1)); border-radius:10px; padding:10px 12px;
  background:var(--dsw-alias-bg-layer-1,#fff); }
.im-profiles-head { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.im-profile-item { border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1)); border-radius:9px; padding:9px 11px;
  margin-top:8px; background:var(--dsw-alias-bg-base,#fff); }
.im-profile-item-off { opacity:.55; }
.im-profile-name { font-weight:600; font-size:13.5px; }
.im-profile-sub { margin-top:3px; }
.im-section-title { font-weight:600; font-size:13px; }
.im-empty { padding:26px; border-radius:10px; text-align:center; font-size:12px;
  border:1px dashed var(--dsw-alias-border-l2,rgba(0,0,0,.18)); color:var(--dsw-alias-label-secondary,#8a9099); }
.im-err { font-size:12px; color:color-mix(in srgb, var(--dsw-alias-state-error-primary,#ec1313) 80%, var(--dsw-alias-label-primary,#0f1115)); }
.im-ok { font-size:12px; color:var(--dsw-alias-state-success-primary,#18a058); }
/* --dsw-alias-bg-l2 never existed; the real token is --dsw-alias-bg-layer-2.
   The dead name always fell back to a light grey, which stranded the
   inherited light-on-dark label on a light slab in the dark theme. */
.im-confirm { border:1px solid var(--dsw-alias-border-l2,#d9dde3); border-radius:8px; padding:8px 10px; margin:8px 0;
  background:var(--dsw-alias-bg-layer-2,#f5f6f8); }
.im-confirm-text { font-size:12px; line-height:1.5; margin-bottom:8px; }
.im-warn { font-size:12px; color:var(--dsw-alias-label-primary,#1f2329); }
.im-meta { font-size:11.5px; color:var(--dsw-alias-label-secondary,#8a9099); word-break:break-all; }
.im-pre { margin:0; padding:12px 14px; border-radius:8px; font-size:11.5px; line-height:1.65;
  background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.04)); color:var(--dsw-alias-label-secondary,#4b5563);
  white-space:pre-wrap; word-break:break-word; max-height:340px; overflow:auto;
  font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; }
.im-switch { display:inline-flex; align-items:center; gap:6px; font-size:12px; cursor:pointer; user-select:none; white-space:nowrap; }
.im-switch input { width:15px; height:15px; margin:0; cursor:pointer; accent-color:var(--dsw-alias-brand-primary,#3b6cff); }
.im-divider { height:1px; background:var(--dsw-alias-border-l1,rgba(0,0,0,.08)); }
.im-status { display:flex; align-items:center; gap:7px; font-size:12px; }
.im-dot { width:7px; height:7px; border-radius:50%; flex:none; background:var(--dsw-alias-label-secondary,#8a9099); }
.im-dot-on { background:var(--dsw-alias-state-success-primary,#18a058); }
.im-dot-off { background:var(--dsw-alias-state-warn-primary,#d97706); }
.im-dot-err { background:var(--dsw-alias-state-error-primary,#d94838); }
.im-body-open { max-height:none; }
.im-more { display:block; margin-top:4px; padding:0; border:0; background:transparent; font-family:inherit;
  font-size:11.5px; color:var(--dsw-alias-brand-primary,#3b6cff); cursor:pointer; user-select:none; text-align:left; }
.im-more:focus-visible { outline:2px solid var(--dsw-alias-brand-primary,#3b6cff); outline-offset:2px; border-radius:4px; }
.im-search-meta { margin-top:5px; }
.im-meter-line { margin-top:5px; }
.im-undo { display:flex; align-items:center; gap:10px; padding:9px 13px; border-radius:8px; font-size:12px;
  border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.14)); background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.04)); }
.im-undo button { border:1px solid var(--dsw-alias-brand-primary,#3b6cff); color:var(--dsw-alias-brand-primary,#3b6cff);
  background:transparent; border-radius:7px; padding:2px 10px; font-size:12px; font-family:inherit; cursor:pointer; }
/* ---- F13 配置集 ---- */
.im-sets { display:flex; flex-direction:column; gap:7px; padding:10px 12px; border-radius:10px;
  border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1)); background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.03)); }
.im-sets-row { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.im-select-set { max-width:220px; }
.im-active-dot { width:7px; height:7px; border-radius:50%; flex:none; background:var(--dsw-alias-brand-primary,#3b6cff); }
.im-inline-form { display:flex; align-items:center; gap:8px; flex-wrap:wrap;
  padding:8px 10px; border-radius:8px; background:var(--dsw-alias-bg-base,#fff);
  border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.18)); }
.im-inline-form .im-input { flex:1; min-width:140px; }
/* ---- F14 版本历史 ---- */
.im-history { border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1)); border-radius:10px; padding:10px 12px;
  background:var(--dsw-alias-bg-layer-1,#fff); }
.im-history-item { display:flex; align-items:center; gap:8px; flex-wrap:wrap; padding:7px 9px; margin-top:7px;
  border-radius:8px; border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1)); background:var(--dsw-alias-bg-base,#fff); }
.im-history-item-current { border-color:var(--dsw-alias-brand-primary,#3b6cff); }
.im-history-sub { font-size:11.5px; color:var(--dsw-alias-label-secondary,#8a9099); }
.im-list-scroll { max-height:260px; overflow:auto; }
/* ---- F16 源码模式 ---- */
.im-source { display:flex; flex-direction:column; gap:8px; }
.im-textarea-source { min-height:340px; font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  font-size:11.5px; line-height:1.6; white-space:pre; }
.im-source-ok { font-size:12px; color:var(--dsw-alias-state-success-primary,#18a058); }
/* ---- F17 本地预演 ---- */
.im-sim-result { display:flex; flex-direction:column; gap:6px; margin-top:6px; }
.im-sim-item { display:flex; align-items:center; gap:8px; flex-wrap:wrap; padding:6px 9px; border-radius:8px;
  border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1)); background:var(--dsw-alias-bg-base,#fff); }
.im-sim-note { font-size:11.5px; color:var(--dsw-alias-label-secondary,#8a9099); }
.im-tag-sim-high { color:color-mix(in srgb, var(--dsw-alias-state-error-primary,#ec1313) 80%, var(--dsw-alias-label-primary,#0f1115)); border-color:currentColor; }
.im-tag-sim-mid { color:color-mix(in srgb, var(--dsw-alias-state-warn-label,#dd8629) 55%, var(--dsw-alias-label-primary,#0f1115)); border-color:currentColor; }
.im-tag-sim-low { color:var(--dsw-alias-label-secondary,#8a9099); border-color:currentColor; }
/* ---- F18 备份位置 ---- */
.im-backup { display:flex; flex-direction:column; gap:8px; }
.im-backup-row { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.im-backup-row .im-input { flex:1; min-width:200px; }
/* ---- F12 诊断与安全状态 ---- */
.im-hostwarn { display:flex; gap:8px; align-items:flex-start; padding:9px 12px; border-radius:8px; font-size:12px;
  /* The orange carries the warning in the frame and fill; the sentence itself
     keeps the body colour so 12px text does not sit at ~2.8:1. */
  color:var(--dsw-alias-label-primary,#1f2329);
  border:1px solid var(--dsw-alias-state-warn-primary,#d97706);
  background:color-mix(in srgb, var(--dsw-alias-state-warn-primary,#d97706) 14%, transparent);
  font-weight:500; }
.im-diag { display:flex; flex-direction:column; gap:8px; }
.im-diag-group { display:flex; flex-direction:column; gap:3px; padding:8px 10px; border-radius:8px;
  border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1)); background:var(--dsw-alias-bg-base,#fff); }
.im-diag-sub { color:var(--dsw-alias-label-secondary,#8a9099); font-size:11.5px; }
.im-diag-fallback { display:flex; flex-direction:column; gap:5px; }
.im-diag-fallback .im-textarea { min-height:170px; font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; font-size:11px; }
/* ---- F7 临时静音 ---- */
.im-master-col { display:flex; flex-direction:column; align-items:flex-end; gap:6px; }
.im-pause-row { display:flex; align-items:center; gap:8px; flex-wrap:wrap; justify-content:flex-end; }
.im-pause-menu { display:flex; flex-direction:column; gap:4px; padding:8px 10px; border-radius:8px;
  border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.18)); background:var(--dsw-alias-bg-base,#fff);
  box-shadow:0 4px 14px rgba(0,0,0,.1); }
.im-pause-bar { display:flex; align-items:center; gap:8px; flex-wrap:wrap; justify-content:flex-end;
  padding:6px 10px; border-radius:8px; font-size:12px;
  border:1px solid var(--dsw-alias-state-warn-primary,#d97706);
  background:color-mix(in srgb, var(--dsw-alias-state-warn-primary,#d97706) 14%, transparent);
  color:var(--dsw-alias-label-primary,#1f2329); }
/* ---- 反馈邮件 ---- */
.im-feedback { display:flex; flex-direction:column; gap:8px; }
.im-feedback-head { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.im-feedback-head .im-section-title { flex:1; }
.im-feedback-form { display:flex; flex-direction:column; gap:8px; padding:10px 12px; border-radius:8px;
  border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1)); background:var(--dsw-alias-bg-base,#fff); }
.im-feedback-form .im-textarea { min-height:110px; }
.im-feedback-hint { font-size:11.5px; color:var(--dsw-alias-label-secondary,#8a9099); }
.im-feedback-actions { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.im-feedback-actions .im-meta { flex:1; }
@media (max-width:640px) { .im-grid2 { grid-template-columns:1fr; } }
`

    /* ---------------- i18n ---------------- */

    /** Our slice of the dictionary registry; one owner per namespace. */
    const NS = 'instruction-memory'

    /**
     * The full UI copy, both shipped locales, identical key sets. zh is the
     * fallback locale (mirrors the official FALLBACK_LOCALE), so a missing en
     * entry must be a build mistake — verify.mjs pins the key sets equal.
     */
    const STRINGS = {
      zh: {
        'section.label': '指令记忆',
        'panel.title': '指令记忆',
        'panel.subtitle': '保存后自动写入系统提示词，对此后所有对话、问答与任务执行生效。',
        'panel.loading': '正在读取指令记忆…',
        'panel.retry': '重新载入',
        'panel.masterSwitch': '总开关',
        'status.mounted': '已挂载到系统提示词——后续每轮对话自动生效（{chars} 字符）',
        'status.notMountedEmpty': '未挂载：当前没有启用中的指令',
        'status.notMounted': '未挂载',
        'err.unrecognized': '宿主返回了无法识别的数据',
        'err.http': '宿主返回 HTTP {status}',
        'err.httpDetail': '宿主返回 HTTP {status}：{detail}',
        'err.timeout': '请求宿主超时（15 秒无响应）',
        'export.failed': '导出失败：宿主返回了无法识别的数据',
        'import.confirm': '导入会把文件里的配置集、条目与用户形象并入当前记忆：现有内容不会被删除，但你当前的排列会被整体改写。注意导入的条目会保留其「触发词」与「适用情形」——一旦命中，该条目会在下一次注入中变成「本轮强制」。确定继续？',
        'import.notJson': '导入文件不是有效的 JSON（{detail}）',
        'import.tooLarge': '文件约 {size} MB，远超本插件可导入的规模（约 {limit} MB 以内）。请确认选择的是「导出」生成的 JSON 文件。',
        'editor.new': '新增指令',
        'editor.edit': '编辑指令',
        'editor.title': '标题',
        'editor.titlePlaceholder': '例如：回答语言',
        'editor.content': '指令内容',
        'editor.contentPlaceholder': '例如：所有回答使用简体中文；不确定需求时先提问再动手。',
        'editor.mode': '生效方式',
        'editor.modeAlways': '始终生效（无条件遵守）',
        'editor.modeAuto': '条件必做（适用情形出现时必须执行）',
        'editor.priority': '优先级',
        'priority.high': '高',
        'priority.normal': '普通',
        'priority.low': '低',
        'editor.when': '适用场景（可选，帮助模型判断何时生效）',
        'editor.whenPlaceholder': '例如：编写或修改代码时',
  'editor.triggers': '触发词（本回合用户说中即提升为「本轮强制」）',
        'editor.save': '保存',
        'editor.saving': '保存中…',
        'editor.cancel': '取消',
        'editor.hint': '保存后对下一轮对话立即生效',
        'editor.needTitleOrContent': '请至少填写标题或指令内容',
        'editor.conflictOverwrite': '这条记忆刚被其他窗口或进程修改过。继续保存会用你当前的编辑内容覆盖对方的修改，确定要继续吗？',
        'editor.confirmDiscard': '当前编辑内容尚未保存，确定放弃这些修改吗？',
        'confirm.yes': '确认',
    'confirm.no': '取消',
        'confirm.queueFull': '待确认的操作已有 {max} 条，请先处理上一条再继续——否则你不知道点【确认】会执行哪一个。',
        'body.expand': '展开全部',
        'body.collapse': '收起',
        'budget.label': '注入字数上限（字符）',
        'budget.unitHint': '单位是字符，不是 token',
        'budget.rangeError': '上限需在 {min} ~ {max} 之间',
        'budget.note': '单位为字符、非 token：按 DeepSeek 分词约 1 个中文字符 ≈ 0.6 token（英文 ≈ 0.3），{max} 字符上限约合 {tokens} token，实际以模型为准。',
        'budget.used': '实际注入 {used} / {budget} 字符（约 {tokens} token，估算）',
        'budget.omitted': '有 {count} 条生效指令因超出上限本轮未注入，可调高上限或调整优先级',
        'tag.omitted': '本轮不注入',
        'tag.truncated': '已截断',
        'tag.omittedTitle': '因超出注入字数上限，本条当前不会进入系统提示词',
        'tag.truncatedTitle': '本条过长，仅开头部分进入系统提示词',
        'rules.label': '生效规则',
        'rules.note': '「始终」无条件生效；「条件必做」在适用情形出现时必须执行。超出上限时按优先级保留，其余暂不注入。',
        'search.placeholder': '搜索指令：标题 / 内容 / 适用场景（共 {count} 条）',
        'search.matchCount': '匹配 {shown} / {total} 条',
        'tags.label': '标签（可选，仅用于在本页分组与筛选，不会注入提示词）',
        'tags.placeholder': '输入标签后回车，逗号分隔多个，例如：代码规范',
        'tags.hint': '每条最多 {max} 个标签，单个不超过 {len} 字符',
    'triggers.hint': '每条最多 {max} 个触发词，单个不超过 {len} 字符；用户消息里出现任一触发词时，该条目在下一次注入中临时提升为「本轮强制」',
        'tags.remove': '移除标签 {tag}',
        'tags.duplicate': '已有同名标签',
        'tags.full': '每条最多 {max} 个标签',
        'filter.all': '全部',
        'filter.tag': '标签',
        'filter.mode': '生效方式',
        'filter.status': '状态',
        'filter.modeAlways': '始终',
        'filter.modeAuto': '条件必做',
        'filter.statusEnabled': '已启用',
        'filter.statusDisabled': '已停用',
        'sort.label': '排序',
        'sort.priority': '按优先级',
        'sort.updated': '按更新时间',
        'sort.title': '按标题',
        'action.batch': '批量操作',
        'batch.exit': '退出批量',
        'batch.selectAll': '全选',
        'batch.selected': '已选 {count} 条',
        'batch.enable': '启用',
        'batch.disable': '停用',
        'batch.priority': '设优先级…',
        'batch.addTags': '加标签…',
        'batch.delete': '删除',
        'batch.confirmDelete': '确定删除选中的 {count} 条指令？删除后无法恢复。',
        'batch.tagPrompt': '输入要添加到 {count} 条指令的标签（多个用逗号分隔）',
        'batch.tagEmpty': '未输入有效的标签',
        'batch.noneSelected': '请先勾选要操作的指令',
        'batch.tagInputPlaceholder': '输入要添加的标签（多个用逗号分隔）',
      'batch.tagConfirm': '添加',
      'batch.tagCancel': '取消',
        'profiles.section': '用户形象',
        'profiles.subtitle': '关于你本人的身份背景、喜好、性格与追求。勾选「使用该形象」后，AI 会在保证回答正确且扣题的前提下据此调整详略、举例与建议侧重；不会为了迎合而改变事实或偏离问题。',
        'profiles.new': '＋ 新增形象',
        'profiles.name': '形象名称',
        'profiles.namePlaceholder': '例如：职业背景 / 沟通偏好 / 性格 / 长期追求',
        'profiles.content': '形象内容',
        'profiles.contentPlaceholder': '描述你本人的情况，例如：有 8 年后端开发经验，技术问题可跳过入门概念；喜欢先给结论、再给可执行步骤，少寒暄。',
        'profiles.use': '使用该形象',
        'profiles.untitled': '未命名形象',
        'profiles.confirmDelete': '确定删除用户形象「{name}」？删除后无法恢复。',
        'profiles.empty': '还没有用户形象。点击「＋ 新增形象」添加关于你本人的信息；不勾选任何形象时，AI 完全按原本方式回答。',
        'profiles.count': '共 {total} 个，使用中 {active} 个',
        'profiles.chars': '已启用形象合计 {count} 字符，与指令共用同一注入字数上限（超出时按序截断，段末会说明）',
        'profiles.truncated': '已截断',
        'profiles.truncatedTitle': '这张形象超过注入字数上限，只有开头进入本轮提示',
        'profiles.omitted': '本轮未包含',
        'profiles.omittedTitle': '这张形象因注入字数上限未进入本轮提示',
        'export.saved': '已请求保存。若保存框被取消、或下载被浏览器/系统拦下，文件不会出现——请重试，或改用下面的「完整 JSON」',
        'export.fallbackHint': '当前环境无法触发文件下载，完整 JSON 已放在下面：全选复制后自行保存',
    'export.androidHint': '已把完整 JSON 放在下方（含 {sets} 个配置集、{entries} 条指令、{profiles} 个形象）：手机端无法触发文件下载，请全选复制后自行保存。',
    'export.bridgeHint': '已向 DSH Go 的岛通道发送 {chunks} 条消息（含 {sets} 个配置集、{entries} 条指令、{profiles} 个形象）。注意：当前 App 版本可能没有「保存为文件」的处理，面板无法确认文件是否落地——若系统分享面板没有出现或没有保存成功，请用下面的完整 JSON。',
    'export.desktopHint': '桌面端：已尝试用浏览器下载通道保存，但宿主的下载处理只接管自身标记的链接，插件无法确认文件是否落地。下面的「完整 JSON」是保底通道——若下载目录里没有文件，请全选复制后自行保存。',
        'export.fallbackClose': '关闭',
        'import.webviewHint': 'Android / WebView 上若文件选择器不弹出，请改用「源码模式」粘贴 JSON',
        'sse.down': '实时更新已断开（连续重试仍失败），数据可能是旧的：请点「重新载入」',
        'profiles.saving': '保存中…',
        'action.new': '＋ 新增指令',
        'action.reload': '重新载入',
        'action.export': '导出',
        'action.import': '导入',
        'action.showPreview': '查看实际注入内容',
        'action.hidePreview': '收起注入内容',
        'stats.count': '共 {total} 条，生效 {active} 条',
        'storage.file': '存储文件：{path}',
        'storage.noFile': '（未写入磁盘）',
        'storage.savedAt': '最近保存：{time}',
        'storage.notSaved': '尚未保存到磁盘',
        'storage.migrated': '已从旧位置迁移：{path}（原文件保留为 *.migrated）',
        'storage.legacyPending': '检测到旧位置（启动目录）有一份记忆：{path}（{entries} 条指令、{profiles} 个形象）。在你确认之前，它不会被导入，也不会进入注入。',
        'storage.legacyAdopt': '导入旧位置数据',
        'storage.legacyDismiss': '忽略',
        'preview.label': '当前注入到每轮系统提示词的内容',
        'preview.empty': '（当前没有生效中的指令）',
        'list.empty': '还没有指令记忆。点击「＋ 新增指令」添加第一条，例如“所有回答使用简体中文”。',
        'list.noMatch': '没有匹配“{query}”的指令。',
        'list.filteredEmpty': '没有符合当前筛选条件的指令。',
        'tag.always': '始终',
        'tag.auto': '条件必做',
        'entry.enabled': '启用',
        'entry.edit': '编辑',
        'entry.delete': '删除',
        'entry.deleteAria': '删除指令「{title}」',
        'entry.untitled': '未命名指令',
        'entry.confirmDelete': '确定删除「{title}」？删除后无法恢复。',
        'entry.when': '适用情形：{when}',
        'entry.updatedAt': '更新于 {time}',
        'undo.deleted': '已删除「{title}」',
        'undo.restore': '撤销删除',
        'undo.dismiss': '知道了',
        'undo.restored': '已恢复刚删除的指令',
        // ---- F13 多情境配置集 ----
        'sets.section': '配置集',
        'sets.note': '把记忆分成互不相干的几套（如「工作」「个人」「某客户」）。注入只使用当前激活的一套；切换只改变注入内容，不会移动或删除任何文本。',
        'sets.total': '全部配置集合计 {total} / {max} 条指令',
        'sets.activeHint': '当前注入「{name}」',
        'sets.create': '＋ 新建',
        'sets.rename': '重命名',
        'sets.duplicate': '复制',
        'sets.delete': '删除',
        'sets.nameLabel': '配置集名称',
        'sets.namePlaceholder': '例如：工作 / 个人 / 某客户',
        'sets.confirm': '确定',
        'sets.nameEmpty': '请先填写配置集名称',
        'sets.itemMeta': '{entries} 条指令 · {profiles} 个形象',
        'sets.activeBadge': '使用中',
        'sets.switch': '切换',
        'sets.switchHint': '切换到该配置集：注入内容立即变更',
        'sets.copySuffix': ' 副本',
        'sets.deleteConfirm': '确定删除配置集「{name}」？其中的 {entries} 条指令与 {profiles} 个用户形象会一并删除，且无法撤销。',
        'sets.deleteActive': '当前激活的配置集不能删除；请先切换到其他配置集。',
        'sets.draftsClosed': '已关闭切换前打开的编辑草稿',
        // ---- F12 诊断与安全状态 ----
        'diag.section': '诊断信息',
        'diag.show': '展开诊断',
        'diag.hide': '收起诊断',
        'diag.copy': '复制诊断信息',
        'diag.copied': '诊断信息已复制到剪贴板',
        'diag.copyManual': '自动复制不可用；请手动全选复制下方文本。',
        'diag.hostWarn': '安全提示：设置路由当前绑定在非回环地址（{host}），同一网络内的设备可以无鉴权访问此页面，请勿在不可信网络暴露；如需对外发布，请阅读 README 的「经反向代理对外发布」。',
    'diag.writeRefused': '写操作已停用：当前 profile 没有宿主的 connection 会话鉴权门。没有该门时，插件无法区分「设置页发出的请求」与「本机任意进程伪造的请求」，因此保存、导入、删除等修改一律返回 503（读取不受影响）。请让宿主提供 connection 服务；单用户设备可用环境变量 DSH_INSTRUCTION_MEMORY_ALLOW_UNGUARDED_WRITES=1 显式恢复（重启后生效）。',
        'diag.hostWarnFence': '安全提示：设置路由当前绑定在非回环地址（{host}），但宿主鉴权门已挂载——访问仍需登录 DSH 后的浏览器会话，未登录请求会被 401/403 拒绝；仍建议只在可信网络暴露。',
        'diag.hostWarnTrusted': '安全提示：设置路由绑定在非回环地址（{host}），且宿主没有发布鉴权服务；当前唯一放行条件是你配置的 {count} 个可信主机名——那只放宽主机名校验，不提供任何身份认证。请仅在可信网络暴露，或改用隧道方案。',
        'diag.groupStorage': '存储',
        'diag.groupInjection': '注入',
        'diag.groupBackup': '备份与历史',
        'diag.groupIssues': '错误与警告',
        'diag.none': '（无）',
        'diag.storagePath': '存储文件',
        'diag.onDisk': '存储文件已在磁盘',
        'diag.loadedFrom': '载入来源',
        'diag.savedAt': '最近保存',
        'diag.rev': '修订号（rev）',
        'diag.registered': '注入已注册',
        'diag.yes': '是',
        'diag.no': '否',
        'diag.pulls': '注入拉取次数（自本次插件启动计数）',
        'diag.chars': '当前注入字符数 / 上限',
        'diag.backupDir': '备份位置',
        'diag.backupDefault': '默认（与存储文件同目录）',
        'diag.backupPath': '覆盖副本（.bak）',
        'diag.historyDir': '版本历史目录',
        'diag.historyCount': '历史快照数',
        'diag.schemaFile': 'Schema 文件',
        'diag.issueStorage': '存储错误',
        'diag.issueWarning': '存储警告',
        'diag.issueHistory': '历史错误',
        'diag.issueSection': '注入错误',
        // ---- 反馈邮件 ----
        'feedback.section': '反馈',
    'feedback.mobileUnavailable': '手机上无法发送反馈：该功能需要宿主进程带 SMTP 配置启动，而 DSH Go 的 App 内进程不继承外部环境变量。请改用桌面版反馈，或到插件仓库提交 issue。',
        'feedback.show': '反馈',
        'feedback.hide': '收起反馈',
        'feedback.intro': '遇到问题或有功能建议？填写下面的表单，通过邮件发送给插件维护者。',
        'feedback.typeLabel': '问题类型',
        'feedback.typeBug': '问题反馈（Bug）',
        'feedback.typeSuggestion': '功能建议',
        'feedback.typeOther': '其他',
        'feedback.titleLabel': '标题',
        'feedback.titlePlaceholder': '一句话概括问题或建议',
        'feedback.bodyLabel': '详细描述',
        'feedback.bodyPlaceholder': '复现步骤、期望结果、实际表现；建议请说明使用场景',
        'feedback.contactLabel': '联系方式（可选）',
        'feedback.contactPlaceholder': '邮箱 / 微信 / GitHub 用户名，便于回复你',
        'feedback.hint': '发送时会自动附带插件版本、DSH / Node 版本、运行平台（系统与架构）、界面语言、时区与浏览器标识（User-Agent），不包含你的指令内容。',
        'feedback.send': '发送反馈',
        'feedback.sending': '正在发送…',
        'feedback.clear': '清空',
        'feedback.sent': '反馈已发送，感谢你的反馈！',
        'feedback.failed': '反馈发送失败，请稍后重试。',
        'feedback.failedDetail': '反馈发送失败：{detail}',
        'feedback.timeout': '等待宿主响应超时（{seconds} 秒）。邮件可能已经发出，请先确认再重试。',
        'feedback.errType': '请选择有效的问题类型',
        'feedback.errTitle': '请填写标题',
        'feedback.errTitleLong': '标题不能超过 {max} 个字符',
        'feedback.errBody': '请补充详细描述（至少 5 个字符）',
        'feedback.errBodyLong': '详细描述不能超过 {max} 个字符',
        'feedback.errContact': '联系方式不能超过 {max} 个字符',
        // ---- F7 临时静音 ----
        'mute.menu': '暂停注入…',
        'mute.30m': '30 分钟',
        'mute.1h': '1 小时',
        'mute.today': '到今天结束',
        'mute.resume': '立即恢复',
        'mute.active': '注入已暂停，剩余 {remaining}',
        'mute.hint': '暂停期间不注入任何指令或用户形象，到期后自动恢复；此状态跨重启保留。',
        'mute.remainingMs': '{m} 分 {s} 秒',
        'mute.remainingH': '{h} 小时 {m} 分',
        // ---- F14 版本历史 ----
        'history.section': '版本历史',
        'history.subtitle': '每次保存都会留一份带时间戳的快照（每台设备最多保留 {max} 份，逐出最旧的）。可在此查看并一键回滚。',
        'history.show': '查看版本历史',
        'history.hide': '收起',
        'history.count': '共 {count} 份',
        'history.loading': '正在读取…',
        'history.empty': '还没有历史快照（第一次保存后出现）。',
        'history.itemMeta': '{entries} 条指令 / {profiles} 个形象 · {size} KB',
        'history.itemMetaLite': '{size} KB（文件较大，未统计条目数）',
        'history.foreign': '来自其他设备（{device}）',
        'history.restore': '回滚到此版本',
        'history.restoreConfirm': '确定把当前记忆整体回滚到 {time} 的快照（rev {rev}，文件 {name}）？当前内容仍保留在 memory.json.bak 中，且回滚本身会生成一份新快照，可以再回滚回来。',
        'history.delete': '删除',
        'history.deleteConfirm': '确定删除这份历史快照？删除后无法恢复。',
        'history.dir': '快照目录：{dir}',
        // ---- F16 源码模式 ----
        'source.mode': '源码模式',
        'source.exit': '退出源码模式',
        'source.section': '源码模式（整份 JSON）',
        'source.subtitle': '直接编辑整份存储文件（与 memory.json 内容一致）。保存时走与手改文件相同的校验与披露，并带 rev 冲突保护；保存后立即生效。',
        'source.save': '保存源码',
        'source.reload': '重新载入最新内容',
        'source.valid': 'JSON 语法正确：{entries} 条指令 / {profiles} 个形象 / {sets} 个配置集',
        'source.invalid': 'JSON 语法错误：{detail}',
        'source.empty': '内容为空',
        'source.notObject': '顶层必须是一个 JSON 对象',
        'source.keepDraft': '保存被拒绝，源码草稿未丢失；可修改后重试，或点「重新载入最新内容」放弃本地修改。',
        'source.reloadConfirm': '重新载入会丢弃当前编辑的源码草稿，确定吗？',
        'source.editorOpen': '请先关闭正在编辑的条目或形象，再进入源码模式',
        'source.truncatedInput': '源码过长（{size} 万字符），已停止实时校验；保存时仍会按上限校验。',
        // ---- F17 本地预演 ----
        'sim.title': '按需指令本地预演',
        'sim.toggle': '本地预演',
        'sim.hide': '收起预演',
        'sim.disclaimer': '本地预演 ≠ 模型的真实判断：这里只用字面关键词匹配各条「按需」指令的适用场景/标题/内容，帮你把「适用场景」写清楚、预判取舍。它不参与注入，也不代表模型实际会不会采纳。',
        'sim.placeholder': '输入一句当前任务描述，例如：帮我改一下这个配置文件',
        'sim.hint': '输入任务描述后，这里会列出字面相关度较高的「按需」指令；结果仅供自查。',
        'sim.levelHigh': '预演·高',
        'sim.levelMid': '预演·中',
        'sim.levelLow': '预演·低',
        'sim.matched': '字面命中：{terms}',
        'sim.noWhen': '未填写「适用场景」，建议补充',
        'sim.none': '没有「按需」指令与这段描述存在字面匹配。',
        'sim.onlyAuto': '仅「按需」指令参与预演；「始终」指令无条件生效，不参与匹配，也不受此结果影响。',
        'sim.summary': '共 {total} 条按需指令，字面命中 {hit} 条',
        'sim.omitted': '本轮因超出字数上限未注入',
        // ---- F18 备份位置 ----
        'backup.section': '备份位置',
        'backup.label': '自定义备份位置（绝对路径；留空 = 与存储文件同目录）',
        'backup.placeholder': '例如 D:\\云盘\\dsh-memory 或 /home/me/cloud/dsh-memory',
        'backup.apply': '应用',
        'backup.exportToDir': '导出到备份目录',
        'backup.hint': '备份位置决定「版本历史」目录与「导出到备份目录」的去向，并额外保留一份 memory.json.bak；存储文件本身（及其跨进程锁）不会移动。它是本机设置，不会随导出文件带到别的机器。',
        'backup.multiDevice': '多设备建议：把备份位置指向本地云盘文件夹，只同步「导出文件」与「history 快照」；不要用云盘同步存储目录本身，两台机器同时写入会互相覆盖。',
        'action.restore': '从备份恢复…',
        'restore.hint': '用导出的备份文件整体替换当前记忆（导入只做合并，无法还原整份）',
        'restore.confirm': '确定用所选备份文件整体替换当前记忆？现有内容仍保留在 memory.json.bak 与版本历史中；配置集、条目与用户形象都会被文件内容替换（备份位置等本机设置保持不变）。',
      },
      en: {
        'section.label': 'Instruction Memory',
        'panel.title': 'Instruction Memory',
        'panel.subtitle': 'Saved instructions are written into the system prompt and apply to every conversation, answer, and task that follows.',
        'panel.loading': 'Loading instruction memory…',
        'panel.retry': 'Reload',
        'panel.masterSwitch': 'Master switch',
        'status.mounted': 'Mounted into the system prompt — effective for every turn that follows ({chars} chars)',
        'status.notMountedEmpty': 'Not mounted: no enabled instructions',
        'status.notMounted': 'Not mounted',
        'err.unrecognized': 'The host returned data this panel cannot recognize',
        'err.http': 'Host returned HTTP {status}',
        'err.httpDetail': 'Host returned HTTP {status}: {detail}',
        'err.timeout': 'Host request timed out (no response for 15 s)',
        'export.failed': 'Export failed: the host returned unrecognized data',
        'import.confirm': 'Import merges the file’s sets, entries and personas into the current memory: nothing is deleted, but your current arrangement is rewritten. Imported entries keep their trigger words and conditions — once one matches, that entry becomes 本轮强制 on the next injection. Continue?',
        'import.notJson': 'The import file is not valid JSON ({detail})',
        'import.tooLarge': 'This file is about {size} MB, far beyond what this plugin can import (keep it within about {limit} MB). Make sure you selected a JSON file produced by Export.',
        'editor.new': 'New instruction',
        'editor.edit': 'Edit instruction',
        'editor.title': 'Title',
        'editor.titlePlaceholder': 'e.g. Response language',
        'editor.content': 'Instruction content',
        'editor.contentPlaceholder': 'e.g. Always answer in Simplified Chinese; ask before acting when the requirement is unclear.',
        'editor.mode': 'Effect mode',
        'editor.modeAlways': 'Always (obeyed unconditionally)',
        'editor.modeAuto': 'On demand (the model judges by relevance)',
        'editor.priority': 'Priority',
        'priority.high': 'High',
        'priority.normal': 'Normal',
        'priority.low': 'Low',
        'editor.when': 'Applicable scenarios (optional; helps the model decide when it applies)',
        'editor.whenPlaceholder': 'e.g. When writing or modifying code',
  'editor.triggers': 'Trigger words (promote to 本轮强制 when the user says one)',
        'editor.save': 'Save',
        'editor.saving': 'Saving…',
        'editor.cancel': 'Cancel',
        'editor.hint': 'Takes effect for the next conversation turn once saved',
        'editor.needTitleOrContent': 'Fill in at least a title or the instruction content',
        'editor.conflictOverwrite': 'Another window or process just changed this entry. Saving now replaces their edit with yours. Continue?',
        'editor.confirmDiscard': 'The draft has unsaved changes. Discard them?',
        'confirm.yes': 'Confirm',
    'confirm.no': 'Cancel',
        'confirm.queueFull': '{max} actions are already waiting for confirmation. Answer the one on screen first — otherwise you cannot tell which action 【Confirm】 runs.',
        'body.expand': 'Show all',
        'body.collapse': 'Show less',
        'budget.label': 'Injection size limit (characters)',
        'budget.unitHint': 'The unit is characters, not tokens',
        'budget.rangeError': 'The limit must be between {min} and {max}',
        'budget.note': 'Characters, not tokens: with DeepSeek tokenization roughly 1 Chinese character ≈ 0.6 token (English ≈ 0.3), the {max}-character ceiling is about {tokens} tokens; actual usage depends on the model.',
        'budget.used': '{used} of {budget} characters actually injected (≈{tokens} tokens, estimate)',
        'budget.omitted': '{count} active entries are not injected this turn because the limit is exceeded; raise the limit or adjust priorities',
        'tag.omitted': 'Not injected',
        'tag.truncated': 'Truncated',
        'tag.omittedTitle': 'This entry currently stays out of the system prompt because the injection size limit is exceeded',
        'tag.truncatedTitle': 'This entry is too long; only its beginning reaches the system prompt',
        'rules.label': 'How instructions apply',
        'rules.note': '“Always” applies unconditionally; “On demand” lets the model judge by relevance. When the limit is exceeded, higher-priority entries are kept and the rest are skipped.',
        'search.placeholder': 'Search instructions: title / content / scenario ({count} in total)',
        'search.matchCount': '{shown} of {total} match',
        'tags.label': 'Tags (optional; used only for grouping/filtering on this page, never injected)',
        'tags.placeholder': 'Type a tag and press Enter; separate several with commas, e.g. code-style',
        'tags.hint': 'Up to {max} tags per entry, each at most {len} characters',
    'triggers.hint': 'Up to {max} trigger words per entry, each at most {len} characters; when a user message contains one, the entry is promoted to 本轮强制 for the next injection',
        'tags.remove': 'Remove tag {tag}',
        'tags.duplicate': 'This tag already exists',
        'tags.full': 'Up to {max} tags per entry',
        'filter.all': 'All',
        'filter.tag': 'Tag',
        'filter.mode': 'Mode',
        'filter.status': 'Status',
        'filter.modeAlways': 'Always',
        'filter.modeAuto': 'On demand',
        'filter.statusEnabled': 'Enabled',
        'filter.statusDisabled': 'Disabled',
        'sort.label': 'Sort',
        'sort.priority': 'By priority',
        'sort.updated': 'By updated time',
        'sort.title': 'By title',
        'action.batch': 'Bulk actions',
        'batch.exit': 'Exit bulk',
        'batch.selectAll': 'Select all',
        'batch.selected': '{count} selected',
        'batch.enable': 'Enable',
        'batch.disable': 'Disable',
        'batch.priority': 'Set priority…',
        'batch.addTags': 'Add tags…',
        'batch.delete': 'Delete',
        'batch.confirmDelete': 'Delete the {count} selected entries? This cannot be undone.',
        'batch.tagPrompt': 'Enter tags to add to {count} entries (separate several with commas)',
        'batch.tagEmpty': 'No valid tag entered',
        'batch.noneSelected': 'Tick the entries to act on first',
        'batch.tagInputPlaceholder': 'Tags to add (separate several with commas)',
      'batch.tagConfirm': 'Add',
      'batch.tagCancel': 'Cancel',
        'profiles.section': 'User persona',
        'profiles.subtitle': 'Facts about you: background, tastes, personality and goals. When “Use this persona” is ticked, the AI adjusts depth, examples and advice to tilt toward you — while staying correct and on-topic; it must never change facts or wander off the question to please you.',
        'profiles.new': '＋ New persona',
        'profiles.name': 'Persona name',
        'profiles.namePlaceholder': 'e.g. Professional background / Communication style / Personality / Goals',
        'profiles.content': 'Persona details',
        'profiles.contentPlaceholder': 'Describe yourself, e.g. 8 years of backend experience, so skip intro concepts; prefers the conclusion first, then actionable steps, no small talk.',
        'profiles.use': 'Use this persona',
        'profiles.untitled': 'Untitled persona',
        'profiles.confirmDelete': 'Delete the persona “{name}”? This cannot be undone.',
        'profiles.empty': 'No persona yet. Click “＋ New persona” to add facts about yourself; with no persona ticked, the AI answers exactly as it normally would.',
        'profiles.count': '{total} in total, {active} in use',
        'profiles.chars': 'Active personas total {count} characters, counted against the same injection limit as instructions (anything over is truncated in order and disclosed at the end)',
        'profiles.truncated': 'Truncated',
        'profiles.truncatedTitle': 'This persona exceeds the injection limit; only its head reached this turn',
        'profiles.omitted': 'Not in this turn',
        'profiles.omittedTitle': 'This persona was dropped by the injection limit and did not reach this turn',
        'export.saved': 'Save requested. If you cancelled the dialog or the download was blocked, no file is written — retry, or use the full JSON below',
        'export.fallbackHint': 'This environment cannot start a file download; the full JSON is below — select all and copy it',
    'export.androidHint': 'The full JSON is below ({sets} sets, {entries} entries, {profiles} personas). This surface cannot start a file download — select all and copy it.',
    'export.bridgeHint': 'Sent {chunks} message(s) to the DSH Go island channel ({sets} sets, {entries} entries, {profiles} personas). Note: this app build may have no "save as file" handler, so the panel cannot confirm a file landed — if no share sheet appeared or nothing was saved, use the full JSON below.',
    'export.desktopHint': 'Desktop: the browser download path was attempted, but the host only claims its own marked links, so the plugin cannot confirm a file landed. The full JSON below is the guaranteed route — if nothing appeared in your downloads, copy it from there.',
        'export.fallbackClose': 'Close',
        'import.webviewHint': 'On Android / WebView, if the file picker does not open, paste the JSON into “Source mode” instead',
        'sse.down': 'Live updates stopped (retries kept failing) and the data may be stale — click “Reload”',
        'profiles.saving': 'Saving…',
        'action.new': '＋ New instruction',
        'action.reload': 'Reload',
        'action.export': 'Export',
        'action.import': 'Import',
        'action.showPreview': 'Show what is actually injected',
        'action.hidePreview': 'Hide injected content',
        'stats.count': '{total} in total, {active} active',
        'storage.file': 'Store file: {path}',
        'storage.noFile': '(not yet written to disk)',
        'storage.savedAt': 'Last saved: {time}',
        'storage.notSaved': 'Not yet saved to disk',
        'storage.migrated': 'Migrated from the old location: {path} (the original is kept as *.migrated)',
        'storage.legacyPending': 'Found a memory store at the old location (startup directory): {path} ({entries} entries, {profiles} profiles). Nothing is imported or injected until you confirm.',
        'storage.legacyAdopt': 'Import the old data',
        'storage.legacyDismiss': 'Ignore',
        'preview.label': 'What the system prompt receives on every turn',
        'preview.empty': '(no active instructions right now)',
        'list.empty': 'No instructions yet. Click “＋ New instruction” to add your first one, e.g. “Always answer in Simplified Chinese”.',
        'list.noMatch': 'No instructions match “{query}”.',
        'list.filteredEmpty': 'No instructions match the current filters.',
        'tag.always': 'Always',
        'tag.auto': 'On demand',
        'entry.enabled': 'Enabled',
        'entry.edit': 'Edit',
        'entry.delete': 'Delete',
        'entry.deleteAria': 'Delete instruction “{title}”',
        'entry.untitled': 'Untitled instruction',
        'entry.confirmDelete': 'Delete “{title}”? This cannot be undone.',
        'entry.when': 'Applies when: {when}',
        'entry.updatedAt': 'Updated {time}',
        'undo.deleted': 'Deleted “{title}”',
        'undo.restore': 'Undo delete',
        'undo.dismiss': 'Dismiss',
        'undo.restored': 'The deleted instruction was restored',
        // ---- F13 instruction sets ----
        'sets.section': 'Instruction sets',
        'sets.note': 'Split memory into independent sets (e.g. Work / Personal / a client). Only the active set is injected; switching changes what is injected and never moves or deletes any text.',
        'sets.total': '{total} of {max} instructions across all sets',
        'sets.activeHint': 'Injecting “{name}”',
        'sets.create': '＋ New',
        'sets.rename': 'Rename',
        'sets.duplicate': 'Duplicate',
        'sets.delete': 'Delete',
        'sets.nameLabel': 'Set name',
        'sets.namePlaceholder': 'e.g. Work / Personal / Acme client',
        'sets.confirm': 'OK',
        'sets.nameEmpty': 'Enter a set name first',
        'sets.itemMeta': '{entries} instructions · {profiles} personas',
        'sets.activeBadge': 'In use',
        'sets.switch': 'Switch',
        'sets.switchHint': 'Switch to this set: the injected content changes immediately',
        'sets.copySuffix': ' copy',
        'sets.deleteConfirm': 'Delete the set “{name}”? Its {entries} instructions and {profiles} personas are deleted with it. This cannot be undone.',
        'sets.deleteActive': 'The active set cannot be deleted; switch to another set first.',
        'sets.draftsClosed': 'The editor draft open before the switch was closed',
        // ---- F12 diagnostics & security panel ----
        'diag.section': 'Diagnostics',
        'diag.show': 'Show diagnostics',
        'diag.hide': 'Hide diagnostics',
        'diag.copy': 'Copy diagnostics',
        'diag.copied': 'Diagnostics copied to the clipboard',
        'diag.copyManual': 'Automatic copy is unavailable; select and copy the text below manually.',
        'diag.hostWarn': 'Security notice: the settings route is bound to a non-loopback address ({host}); other devices on the same network can reach this page without authentication. Do not expose it on an untrusted network — for public deployments read “Publishing behind a reverse proxy” in the README.',
    'diag.writeRefused': 'Writes are disabled: this profile has no host `connection` authentication fence. Without it the plugin cannot tell "the settings page sent this" from "any local process forged this", so saves, imports and deletes all answer 503 (reads still work). Let the host provide the connection service, or — on a single-user device — set DSH_INSTRUCTION_MEMORY_ALLOW_UNGUARDED_WRITES=1 and restart.',
        'diag.hostWarnFence': 'Security notice: the settings route is bound to a non-loopback address ({host}), but the host authentication fence is attached — access still requires a signed-in DSH browser session, and unauthenticated requests are refused with 401/403. Keep it on a trusted network anyway.',
        'diag.hostWarnTrusted': 'Security notice: the settings route is bound to a non-loopback address ({host}) and the host publishes no authentication service; the only thing letting requests in is your {count} trusted hostname(s) — that relaxes a hostname check, it does not authenticate anyone. Keep it on a trusted network or use a tunnel.',
        'diag.groupStorage': 'Storage',
        'diag.groupInjection': 'Injection',
        'diag.groupBackup': 'Backup & history',
        'diag.groupIssues': 'Errors & warnings',
        'diag.none': '(none)',
        'diag.storagePath': 'Store file',
        'diag.onDisk': 'Store file on disk',
        'diag.loadedFrom': 'Loaded from',
        'diag.savedAt': 'Last saved',
        'diag.rev': 'Revision (rev)',
        'diag.registered': 'Section registered',
        'diag.yes': 'yes',
        'diag.no': 'no',
        'diag.pulls': 'Prompt pulls (counted since this plugin started)',
        'diag.chars': 'Injected chars / budget',
        'diag.backupDir': 'Backup location',
        'diag.backupDefault': 'default (next to the store file)',
        'diag.backupPath': 'Rolling copy (.bak)',
        'diag.historyDir': 'History directory',
        'diag.historyCount': 'History snapshots',
        'diag.schemaFile': 'Schema file',
        'diag.issueStorage': 'Storage error',
        'diag.issueWarning': 'Storage warning',
        'diag.issueHistory': 'History error',
        'diag.issueSection': 'Injection error',
        // ---- feedback mail ----
        'feedback.section': 'Feedback',
    'feedback.mobileUnavailable': 'Feedback cannot be sent from the phone: it needs SMTP configuration in the host process, and the DSH Go shell clears the environment. Use the desktop build, or open an issue in the plugin repository.',
        'feedback.show': 'Feedback',
        'feedback.hide': 'Hide feedback',
        'feedback.intro': 'Found a problem or have a suggestion? Send it to the plugin maintainer by email with the form below.',
        'feedback.typeLabel': 'Category',
        'feedback.typeBug': 'Problem report (bug)',
        'feedback.typeSuggestion': 'Feature request',
        'feedback.typeOther': 'Other',
        'feedback.titleLabel': 'Title',
        'feedback.titlePlaceholder': 'Sum up the problem or suggestion in one line',
        'feedback.bodyLabel': 'Details',
        'feedback.bodyPlaceholder': 'Steps to reproduce, expected result, actual result; for a suggestion, describe the use case',
        'feedback.contactLabel': 'Contact (optional)',
        'feedback.contactPlaceholder': 'Email / WeChat / GitHub handle so the maintainer can reply',
        'feedback.hint': 'The mail automatically includes the plugin version, DSH / Node versions, platform (OS and arch), interface locale, time zone and browser User-Agent — never your instruction content.',
        'feedback.send': 'Send feedback',
        'feedback.sending': 'Sending…',
        'feedback.clear': 'Clear',
        'feedback.sent': 'Feedback sent — thank you!',
        'feedback.failed': 'Could not send the feedback. Please try again later.',
        'feedback.failedDetail': 'Could not send the feedback: {detail}',
        'feedback.timeout': 'Timed out waiting for the host ({seconds} s). The mail may already have been sent — check before retrying.',
        'feedback.errType': 'Choose a valid category',
        'feedback.errTitle': 'Enter a title',
        'feedback.errTitleLong': 'The title must be at most {max} characters',
        'feedback.errBody': 'Add a description (at least 5 characters)',
        'feedback.errBodyLong': 'The description must be at most {max} characters',
        'feedback.errContact': 'The contact must be at most {max} characters',
        // ---- F7 temporary mute ----
        'mute.menu': 'Pause injection…',
        'mute.30m': '30 minutes',
        'mute.1h': '1 hour',
        'mute.today': 'Until the end of today',
        'mute.resume': 'Resume now',
        'mute.active': 'Injection paused — {remaining} left',
        'mute.hint': 'While paused, neither instructions nor personas are injected. It resumes automatically and survives a restart.',
        'mute.remainingMs': '{m}m {s}s',
        'mute.remainingH': '{h}h {m}m',
        // ---- F14 version history ----
        'history.section': 'Version history',
        'history.subtitle': 'Every save leaves a timestamped snapshot ({max} kept per device, oldest evicted first). Review them here and roll back with one click.',
        'history.show': 'Show version history',
        'history.hide': 'Hide',
        'history.count': '{count} snapshots',
        'history.loading': 'Loading…',
        'history.empty': 'No snapshots yet (the first save creates one).',
        'history.itemMeta': '{entries} instructions / {profiles} personas · {size} KB',
        'history.itemMetaLite': '{size} KB (file too large to count items)',
        'history.foreign': 'From another device ({device})',
        'history.restore': 'Roll back to this',
        'history.restoreConfirm': 'Roll the whole memory back to the snapshot from {time} (rev {rev}, file {name})? The current content stays in memory.json.bak, and the rollback itself creates a new snapshot, so you can roll forward again.',
        'history.delete': 'Delete',
        'history.deleteConfirm': 'Delete this snapshot? This cannot be undone.',
        'history.dir': 'Snapshot folder: {dir}',
        // ---- F16 source mode ----
        'source.mode': 'Source mode',
        'source.exit': 'Exit source mode',
        'source.section': 'Source mode (whole JSON)',
        'source.subtitle': 'Edit the whole store file (identical to memory.json). Saving runs the same validation and disclosures as a hand edit, carries rev conflict protection, and takes effect immediately.',
        'source.save': 'Save source',
        'source.reload': 'Reload latest',
        'source.valid': 'Valid JSON: {entries} instructions / {profiles} personas / {sets} sets',
        'source.invalid': 'Invalid JSON: {detail}',
        'source.empty': 'The content is empty',
        'source.notObject': 'The top level must be a JSON object',
        'source.keepDraft': 'The save was refused and your draft is intact; fix it and retry, or click “Reload latest” to discard local edits.',
        'source.reloadConfirm': 'Reloading discards the source draft you are editing. Continue?',
        'source.editorOpen': 'Close the open entry/persona editor before entering source mode',
        'source.truncatedInput': 'The source is very long ({size}0k characters); live validation is paused. Saving still enforces the limit.',
        // ---- F17 local preview ----
        'sim.title': 'Local preview of on-demand rules',
        'sim.toggle': 'Local preview',
        'sim.hide': 'Hide preview',
        'sim.disclaimer': 'A local preview is NOT the model’s actual judgement: it only matches literal keywords against each on-demand rule’s scenario/title/content to help you sharpen the scenario field and predict trade-offs. It does not take part in injection and says nothing about whether the model would actually follow the rule.',
        'sim.placeholder': 'Describe the current task, e.g. help me edit this config file',
        'sim.hint': 'Type a task description to list the on-demand rules with the strongest literal overlap; the result is for your own inspection.',
        'sim.levelHigh': 'Preview · high',
        'sim.levelMid': 'Preview · medium',
        'sim.levelLow': 'Preview · low',
        'sim.matched': 'Literal matches: {terms}',
        'sim.noWhen': 'No scenario text — consider adding one',
        'sim.none': 'No on-demand rule overlaps this description literally.',
        'sim.onlyAuto': 'Only on-demand rules take part in the preview; always-on rules apply unconditionally and are unaffected by this result.',
        'sim.summary': '{total} on-demand rules, {hit} with a literal match',
        'sim.omitted': 'Not injected this round (over the size limit)',
        // ---- F18 backup location ----
        'backup.section': 'Backup location',
        'backup.label': 'Custom backup location (absolute path; empty = next to the store file)',
        'backup.placeholder': 'e.g. D:\\cloud\\dsh-memory or /home/me/cloud/dsh-memory',
        'backup.apply': 'Apply',
        'backup.exportToDir': 'Export to backup folder',
        'backup.hint': 'This folder holds the version-history directory and the “Export to backup folder” target, and keeps one extra memory.json.bak. The store file itself (and its cross-process lock) never moves. It is machine-local and is not carried to another machine by an export.',
        'backup.multiDevice': 'Multi-device tip: point this at a local cloud-sync folder and let only the export files and history snapshots sync. Do not sync the store directory itself — two machines writing at once would overwrite each other.',
        'action.restore': 'Restore from backup…',
        'restore.hint': 'Replace the whole memory with an exported backup file (import only merges, so it cannot restore a whole store)',
        'restore.confirm': 'Replace the whole memory with the selected backup file? The current content stays in memory.json.bak and in the version history; sets, instructions and personas are all replaced by the file (machine-local settings such as the backup location are kept).',
      },
    }

    /** Same placeholder semantics as the official LocaleService.interpolate. */
    function interpolate(template, params) {
      if (!params) return template
      return template.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match))
    }

    /**
     * A translator bound to one fixed locale, straight from the built-in
     * dictionaries. Lookup chain: the locale's own entry -> the zh fallback ->
     * the key itself (a missing translation stays visible as the key, fail
     * loud like the official registry, never a blank).
     */
    function dictionaryT(locale) {
      const dict = STRINGS[locale] !== undefined ? STRINGS[locale] : STRINGS.zh
      return (key, params) => {
        const template = dict[key] !== undefined ? dict[key] : STRINGS.zh[key]
        if (template === undefined) return key
        return interpolate(template, params)
      }
    }

    /**
     * The browser's own language, matched on the primary subtag exactly like
     * the official detectBrowserLocale (`zh-Hans-CN` -> zh, `en-GB` -> en).
     * `window` is the browser test, not `navigator`: Node exposes a global
     * navigator reporting the machine's language, which must not decide the
     * locale for non-browser runs. Used only when the official locale service
     * is unavailable; resolved once (there is no UI to switch it mid-session).
     */
    function detectFallbackLocale() {
      if (typeof window === 'undefined' || typeof navigator === 'undefined') return 'zh'
      const tags = []
      if (Array.isArray(navigator.languages)) tags.push(...navigator.languages)
      if (navigator.language) tags.push(navigator.language)
      for (const tag of tags) {
        const primary = String(tag).toLowerCase().split('-')[0]
        if (STRINGS[primary] !== undefined) return primary
      }
      return 'zh'
    }

    // The runtime context of the running apply(); kept for lazy service lookups
    // because the locale service may publish before OR after this plugin.
    let runtimeCtx = null
    // The official LocaleService once adopted; null = built-in fallback.
    let adoptedService = null
    let serviceBoundT = null
    let fallbackT = null
    const localeListeners = new Set()

    function notifyLocaleListeners() {
      for (const listener of [...localeListeners]) {
        try { listener() } catch (err) {
          // One crashed listener must not break the notification for the rest.
        }
      }
    }

    /** Subscribe to locale switches and late service adoptions. */
    function onLocaleChange(listener) {
      localeListeners.add(listener)
      return () => { localeListeners.delete(listener) }
    }

    /** The official service if it is published right now, else null. */
    function peekLocaleService(ctx) {
      const owner = ctx !== undefined && ctx !== null ? ctx : runtimeCtx
      if (owner === null) return null
      let svc = null
      try {
        if (typeof owner.get === 'function') svc = owner.get('locale') || null
        if (svc === null && owner.locale !== undefined) svc = owner.locale
      } catch (err) {
        svc = null
      }
      return svc
    }

    /**
     * Start routing t() through the official LocaleService: register our
     * dictionaries (single occupant per namespace; a re-adoption of the same
     * instance rethrows harmlessly because the first dictionaries are
     * byte-identical), subscribe to its changes, and re-render every mounted
     * panel. Idempotent; shape-checked so a hostile or alien 'locale' service
     * can never break the panel — the built-in fallback just stays in charge.
     */
    function adoptLocaleService(svc) {
      if (svc === null || typeof svc !== 'object') return false
      if (typeof svc.register !== 'function' || typeof svc.bind !== 'function' || typeof svc.subscribe !== 'function') return false
      if (adoptedService === svc) return true
      try {
        svc.register(NS, { zh: STRINGS.zh, en: STRINGS.en })
      } catch (err) {
        // The namespace is already populated — by an earlier fiber life of
        // this same plugin with identical dictionaries. Binding still works.
      }
      try {
        svc.subscribe(notifyLocaleListeners)
      } catch (err) {
        // A service without working subscriptions still translates; the panel
        // then only refreshes on remount instead of on every switch.
      }
      try {
        serviceBoundT = svc.bind(NS)
      } catch (err) {
        return false
      }
      adoptedService = svc
      notifyLocaleListeners()
      return true
    }

    /**
     * The panel's translator. Reads the ACTIVE locale at call time, so a
     * re-render is all it takes to follow a language switch.
     */
    function t(key, params) {
      if (serviceBoundT !== null) return serviceBoundT(key, params)
      if (fallbackT === null) fallbackT = dictionaryT(detectFallbackLocale())
      return fallbackT(key, params)
    }

    /* ---------------- data helpers ---------------- */

    // Mirror the Host's tag limits (lib/index.js) as FALLBACKS ONLY. The Host
    // publishes the authoritative values in snapshot.limits; these constants
    // keep the editor usable against an older Host that predates them.
    const MAX_TAGS = 8
    const MAX_TAG_LEN = 24
    /**
     * v1.6.0's trigger list had its own ceilings in the host
     * (`MAX_TRIGGERS`/`MAX_TRIGGER_LENGTH`). They equal the tag ceilings today,
     * but that was a numerical coincidence, not a contract: the editor used to
     * slice at a hard-coded 8 and reuse the tag caps, so changing either host
     * limit would leave the panel silently disagreeing with the loader. These
     * two defaults only stand in for a host that predates the published limits.
     */
    const MAX_TRIGGERS = 8
    const MAX_TRIGGER_LEN = 24
    const DEFAULT_MAX_TITLE = 120
    const DEFAULT_MAX_CONTENT = 6000
    const DEFAULT_MAX_WHEN = 200

    /**
     * Per-field ceilings for the entry editor.
     *
     * These used to be hard-coded at the call sites (120/6000/200, tags 8/24),
     * which meant a Host-side limit change left the panel silently disagreeing
     * with the loader: the editor accepted text the Host then truncated, with a
     * notice the user could not have predicted. The Host now publishes every
     * one of them; the historical defaults remain only for older Hosts.
     */
    function fieldLimitsOf(limits) {
      const source = limits !== null && typeof limits === 'object' ? limits : {}
      const pick = (key, fallback) => (
        typeof source[key] === 'number' && Number.isFinite(source[key]) && source[key] > 0 ? source[key] : fallback
      )
      return {
        maxTitle: pick('maxTitle', DEFAULT_MAX_TITLE),
        maxContent: pick('maxContent', DEFAULT_MAX_CONTENT),
        maxWhen: pick('maxWhen', DEFAULT_MAX_WHEN),
        maxTags: pick('maxTagsPerEntry', MAX_TAGS),
        maxTagLength: pick('maxTagLength', MAX_TAG_LEN),
        maxTriggers: pick('maxTriggers', MAX_TRIGGERS),
        maxTriggerLength: pick('maxTriggerLength', MAX_TRIGGER_LEN),
      }
    }

    /**
     * The same ceilings, selected for the box being rendered: tags and trigger
     * words share the parsing rules but not the limits.
     */
    function capsFor(limits, kind) {
      const caps = fieldLimitsOf(limits)
      return kind === 'triggers'
        ? { ...caps, maxTags: caps.maxTriggers, maxTagLength: caps.maxTriggerLength }
        : caps
    }

    /**
     * Parse free text typed into the tag box into normalised tag candidates.
     * Tags are split on commas (ASCII/full-width), semicolons and newlines —
     * never spaces, so a tag may contain spaces. Each piece is trimmed,
     * collapsed to one line, cut to the length cap, de-duplicated and capped at
     * the count cap. Both caps come from the snapshot when supplied. Pinned as
     * a pure export.
     */
    function parseTagInput(text, limits, kind) {
      if (typeof text !== 'string') return []
      const caps = capsFor(limits, kind)
      const out = []
      const seen = new Set()
      for (const piece of text.split(/[,，;；\n\r]+/)) {
        const tag = piece.replace(/\s+/g, ' ').trim().slice(0, caps.maxTagLength)
        if (tag === '' || seen.has(tag)) continue
        seen.add(tag)
        if (out.length >= caps.maxTags) break
        out.push(tag)
      }
      return out
    }

    /**
     * Decide what a `window.prompt` call site should do, without assuming the
     * API works. Pinned as a pure export so the Electron path is testable in
     * Node.
     *
     * Three outcomes, and the difference between the last two is the whole
     * point: Electron 44 installs
     * `window.prompt = function () { throw new Error("prompt() is not
     * supported.") }` (and propagates it through contextBridge), so `typeof`
     * still reports 'function' and a type guard cannot tell it apart from a
     * real prompt. Cancel returns `null` from a WORKING prompt and must stay a
     * deliberate no; only a throw (or a missing API) may open the fallback form.
     *
     * @param {((message: string, initial: string) => string | null) | null} ask
     * @param {string} message
     * @returns {{ kind: 'unavailable' } | { kind: 'cancel' } | { kind: 'answer', text: string }}
     */
    function batchTagOutcome(ask, message, options) {
      if (typeof ask !== 'function') return { kind: 'unavailable' }
      let answer
      try {
        answer = ask(message, '')
      } catch (err) {
        return { kind: 'unavailable' }
      }
      // Android WebView is a FOURTH shape this helper did not know about: it
      // keeps `window.prompt` as a function and does not throw, but with no
      // WebChromeClient.onJsPrompt it returns `null` immediately — never
      // showing a dialog. Treating that as "the user pressed Cancel" turned the
      // bulk-tag action into a silent no-op, and the inline fallback form below
      // was unreachable. The caller passes `nullMeansUnavailable` when it knows
      // the runtime cannot show a dialog.
      const nullIsUnavailable = options !== null && typeof options === 'object'
        && options.nullMeansUnavailable === true
      if (answer === null) return nullIsUnavailable ? { kind: 'unavailable' } : { kind: 'cancel' }
      if (typeof answer !== 'string') return { kind: 'unavailable' }
      return { kind: 'answer', text: answer }
    }

    function cloneEntry(entry) {
      return {
        id: entry.id,
        title: entry.title,
        content: entry.content,
        mode: entry.mode,
        when: entry.when,
        triggers: Array.isArray(entry.triggers) ? entry.triggers.slice(0, MAX_TRIGGERS) : [],
        priority: entry.priority,
        enabled: entry.enabled,
        tags: Array.isArray(entry.tags) ? entry.tags.slice() : [],
        updatedAt: entry.updatedAt,
      }
    }

    // ---- User persona ("用户形象") drafts ----
    function cloneProfile(profile) {
      return {
        id: profile.id,
        name: profile.name,
        content: profile.content,
        enabled: profile.enabled === true,
        updatedAt: profile.updatedAt,
      }
    }

    function blankProfileDraft() {
      return { id: '', name: '', content: '', enabled: true, updatedAt: 0 }
    }

    /** Whether a profile editor differs from the stored version (or a blank new one). */
    function profileIsDirty(draft, profiles) {
      const base = draft.id === ''
        ? blankProfileDraft()
        : (profiles || []).find((profile) => profile.id === draft.id)
      if (base === undefined) return true
      return base.name !== draft.name || base.content !== draft.content || base.enabled !== draft.enabled
    }

    function blankDraft() {
      return { id: '', title: '', content: '', mode: 'always', when: '', priority: 1, enabled: true, tags: [], triggers: [], updatedAt: 0 }
    }

    /**
     * Whether the editor draft carries edits the user would lose by cancelling.
     *
     * Cancelling used to discard the draft instantly — one stray click on 取消
     * and a half-typed 6,000-character instruction was gone. Now a blank new
     * draft, or a copy of an existing entry with nothing touched, still cancels
     * silently; anything else asks first. `updatedAt` is excluded because the
     * Host stamps it on save — it is never user-typed. If the draft's base
     * entry no longer exists (deleted from another window), treat it as dirty:
     * confirming is always the safe direction.
     */
    function draftIsDirty(draft, entries) {
      const fields = ['title', 'content', 'mode', 'when', 'priority', 'enabled']
      const base = draft.id === '' ? blankDraft() : (entries || []).find((entry) => entry.id === draft.id)
      if (base === undefined) return true
      if (fields.some((field) => String(draft[field]) !== String(base[field]))) return true
      // Tags are an optional array that may be absent on old entries; compare
      // a normalised form so [] and undefined both read as "no tags".
      const tagsKey = (entry) => (Array.isArray(entry && entry.tags) ? entry.tags : []).join('')
      return tagsKey(draft) !== tagsKey(base)
    }

    const CONFIRM_YES = 'yes'
    const CONFIRM_NO = 'no'
    const CONFIRM_UNAVAILABLE = 'unavailable'
    /**
     * 1.6.9: how many parked questions the panel will hold.
     *
     * Four is enough for the real pattern ("delete, delete, import, restore")
     * and small enough that the bar stays honest: the head is what the operator
     * reads, so a long tail is invisible work. See confirmThen for why an
     * unbounded queue was wrong.
     */
    const MAX_PENDING_CONFIRMS = 4

    /**
     * DSH Go island chunking, in BYTES (1.6.4).
     *
     * The bridge's ceiling is `IslandMessageLimits.maxBytes` = 16 KB, counted by
     * the shell as `raw.length` — UTF-16 units of the DECODED JSON string
     * (`island_messages.dart`). Two earlier budgets were wrong for that:
     * 6000 JS code units (a 6000-character CJK chunk serialised to 18098 bytes)
     * and then 12 KiB of raw UTF-8 (1.6.4), which ignored JSON escaping: `"` and
     * `\` cost two units each and a control character costs six, so a quote- or
     * backslash-heavy chunk (code, JSON, Windows paths) measured 24678 and a
     * control-character payload 73830 — both well past 16384. `splitForBridge`
     * below charges the ESCAPED cost per code point instead.
     */
    const ISLAND_CHUNK_BYTES = 12 * 1024
    /** The shell's ceiling, in UTF-16 units of the serialised frame. */
    const ISLAND_FRAME_LIMIT = 16 * 1024

    /** UTF-8 length of one code point (no Buffer/TextEncoder dependency). */
    function utf8SizeOf(ch) {
      const code = typeof ch.codePointAt === 'function' ? ch.codePointAt(0) : 0
      if (code <= 0x7f) return 1
      if (code <= 0x7ff) return 2
      if (code <= 0xffff) return 3
      return 4
    }

    /**
     * UTF-16 units one code point costs INSIDE a JSON string: `"` and `\` become
     * two-unit escapes, a C0 control becomes a six-unit `\u00XX`, a surrogate
     * pair is two units, everything else one. Exactly what `JSON.stringify`
     * does, without building the string per character.
     */
    function islandJsonCost(ch) {
      const code = typeof ch.codePointAt === 'function' ? ch.codePointAt(0) : 0
      if (code === 0x22 || code === 0x5c) return 2
      if (code < 0x20) return 6
      if (code > 0xffff) return 2
      return 1
    }

    /**
     * Split `text` so that every FRAME — the JSON envelope plus the chunk, as
     * `JSON.stringify` would produce it — stays inside the shell's 16 KiB
     * ceiling, never cutting a surrogate pair. `id`/`name` are passed so the
     * envelope's own cost is charged against the budget; the fixed slack covers
     * `last` flipping and the chunking of the id (which is ASCII by design).
     */
    function splitForBridge(text, name, id) {
      if (typeof text !== 'string' || text === '') return []
      const envelope = JSON.stringify({
        t: 'save', id: typeof id === 'string' ? id : 'im-xxxxxxxx', name: typeof name === 'string' ? name : '', data: '', last: false,
      }).length
      const budget = Math.max(256, ISLAND_FRAME_LIMIT - envelope - 64)
      const out = []
      let current = ''
      let units = 0
      for (const ch of text) {
        const cost = islandJsonCost(ch)
        if (units + cost > budget && current !== '') {
          out.push(current)
          current = ''
          units = 0
        }
        current += ch
        units += cost
      }
      if (current !== '') out.push(current)
      return out
    }

    /**
     * Split `text` so that every piece fits `maxBytes` of UTF-8, never cutting
     * a surrogate pair in half (iteration is by code point, so an emoji or a
     * CJK ext-B character can never be torn). An empty string yields no pieces.
     */
    function splitByBytes(text, maxBytes) {
      if (typeof text !== 'string' || text === '') return []
      const limit = typeof maxBytes === 'number' && Number.isFinite(maxBytes) && maxBytes >= 256
        ? Math.floor(maxBytes)
        : ISLAND_CHUNK_BYTES
      const out = []
      let current = ''
      let bytes = 0
      for (const ch of text) {
        const size = utf8SizeOf(ch)
        if (bytes + size > limit && current !== '') {
          out.push(current)
          current = ''
          bytes = 0
        }
        current += ch
        bytes += size
      }
      if (current !== '') out.push(current)
      return out
    }

    /**
     * UA half of the Android/WebView detection, at module scope so the dialog
     * probe below can use it. `isAndroidWebView()` (inside the panel) keeps the
     * same predicate; 1.6.4 also treats the presence of the island bridge as a
     * positive signal, because a custom UA would otherwise look like a desktop
     * browser and take the blob-download branch that can never work there.
     */
    function looksLikeAndroidWebView() {
      try {
        const ua = typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string'
          ? navigator.userAgent
          : ''
        return /;\s*wv\)/i.test(ua) || (/Android/i.test(ua) && !/Chrome\/\d+/i.test(ua))
      } catch {
        return false
      }
    }

    /**
     * S3 (1.6.5): the island bridge counts only when it can actually take a
     * message. `window.DshGoIsland = {}` — set by any script, or by another
     * plugin sharing this settings page — used to flip the whole mobile branch
     * (no blob export, feedback form replaced by a note, confirmations pushed
     * onto the arm-leak route), while `sendToAppBridge` itself required
     * `postMessage`. Both judgments agree now.
     */
    function hasIslandBridge(target) {
      try {
        const current = target === undefined
          ? (typeof window !== 'undefined' ? window : undefined)
          : target
        return current !== undefined && current !== null
          && current.DshGoIsland !== undefined && current.DshGoIsland !== null
          && typeof current.DshGoIsland.postMessage === 'function'
      } catch {
        return false
      }
    }

    /**
     * Can `window.confirm` be believed on this surface?
     *
     * DSH Go's WebView sets a NavigationDelegate and `DshGoIsland`, and NO
     * `WebChromeClient.onJsConfirm` (`island_handle.dart`). A confirm() there
     * does not throw and does not show anything: it returns `false`
     * immediately. `askConfirm` used to read that as "the user pressed
     * Cancel", so eight destructive actions — entry delete, bulk delete,
     * persona delete, set delete, history restore/delete, whole-store restore
     * and import — became silent no-ops on the phone. Since 1.6.5 the callers
     * park the question in the panel instead of relying on a dialog at all, so
     * there is no "unavailable" dead end left to explain.
     *
     * Electron already had a sibling problem with `prompt()` (exists, throws);
     * the WebView shape is the same class, one layer quieter.
     */
    function confirmDialogsAreTrustworthy() {
      try {
        if (typeof window === 'undefined') return false
        if (looksLikeAndroidWebView()) return false
        if (hasIslandBridge()) return false
        return typeof window.confirm === 'function'
      } catch {
        return false
      }
    }

    /**
     * The single gate every confirmation goes through.
     *
     * Two different fallbacks used to be hard-coded at the call sites, which
     * meant the same class of irreversible action behaved differently
     * depending on the shell: bulk delete, set delete, persona delete and
     * single-entry delete all PROCEEDED when `window.confirm` was missing
     * (`typeof confirm === 'function' && !confirm(…)` short-circuits to false),
     * while version rollback and whole-store restore REFUSED. On top of that,
     * Electron 44 ships a `prompt()` that exists but throws — `typeof` still
     * says 'function' — so a `typeof`-only guard proves nothing.
     *
     * Three outcomes, not two, because "the user said no" and "this shell has
     * no dialog" need different UI: the first is silent, the second must tell
     * the user why nothing happened instead of swallowing the click.
     *
     * `unavailable` makes the fallback explicit per call site, chosen by what
     * is actually at stake:
     *   - 'deny'  (default) — durable data (entries, sets, personas, history,
     *             a whole-store restore). If no dialog exists, do NOT destroy
     *             anything.
     *   - 'allow' — unsaved drafts only (leaving the editor, reloading the
     *             source view). Nothing on disk is lost, and refusing here
     *             would trap the user with a dead button, which is why
     *             verify.mjs pins this fallback.
     */
    function askConfirm(message, unavailable = 'deny') {
      const fallback = unavailable === 'allow'
      if (typeof window === 'undefined' || typeof window.confirm !== 'function') {
        return fallback ? CONFIRM_YES : CONFIRM_UNAVAILABLE
      }
      // A dialog that CANNOT be shown is not a "no" (1.6.4). On DSH Go the
      // function exists and answers `false` without ever rendering anything;
      // treating that as a cancel made every destructive action a silent
      // no-op. The callers now route CONFIRM_UNAVAILABLE to an in-panel
      // confirmation, so the action still happens — after the user actually
      // sees what it is.
      if (!confirmDialogsAreTrustworthy()) {
        return fallback ? CONFIRM_YES : CONFIRM_UNAVAILABLE
      }
      try {
        return window.confirm(message) === true ? CONFIRM_YES : CONFIRM_NO
      } catch {
        // A dialog stub that exists but throws (the Electron 44 `prompt()`
        // pattern, seen in the desktop shell).
        return fallback ? CONFIRM_YES : CONFIRM_UNAVAILABLE
      }
    }

    /**
     * Ask before throwing the draft away. Falls back to "yes" when no dialog
     * is available (a bare webview without window.confirm): blocking the
     * cancel button entirely would be worse than the old instant discard, and
     * no saved data is lost either way.
     */
    function confirmDiscard() {
      return askConfirm(t('editor.confirmDiscard'), 'allow') === CONFIRM_YES
    }

    /**
     * Accept both response shapes the Host can produce: the
     * `{ ok, message, snapshot }` envelope used by the mutating methods, and a
     * bare snapshot. Returns null only when no usable snapshot is present.
     */
    function normalizeResult(result) {
      if (result === null || typeof result !== 'object') return null
      const hasEnvelope = result.snapshot !== undefined && result.snapshot !== null
      const snapshot = hasEnvelope ? result.snapshot : result
      // data === null passes a typeof check but poisons every consumer that
      // reads data.budgetChars; it is exactly as unusable as a missing data.
      if (snapshot === null || typeof snapshot !== 'object' || Array.isArray(snapshot)) return null
      const data = snapshot.data
      if (data === undefined || data === null || typeof data !== 'object' || Array.isArray(data)) return null
      // Every consumer reads data.entries and deriveListState() slices it; a
      // non-array threw mid-render instead of surfacing a readable error.
      if (!Array.isArray(data.entries)) return null
      return {
        snapshot,
        ok: result.ok !== false,
        message: typeof result.message === 'string' ? result.message : '',
        conflict: result.conflict === true,
      }
    }

    /**
     * Whether two snapshots carry identical content.
     *
     * The Host pushes every persisted change to every open panel, so the window
     * that issued the command receives an SSE frame matching the POST response
     * it already absorbed. Re-absorbing would not corrupt anything, but it
     * would replace the response's message ('已保存…' / a truncation notice)
     * with the frame's empty one — the success feedback would blink out a tick
     * after appearing. An identical frame is therefore dropped instead.
     */
    function sameSnapshot(a, b) {
      return a !== null && typeof a === 'object'
        && b !== null && typeof b === 'object'
        && JSON.stringify(a) === JSON.stringify(b)
    }

    /**
     * Cheap import gate, run on the File's byte size BEFORE the file is read.
     *
     * Picking the wrong file (a log, a dataset, a lockfile — tens or hundreds
     * of MB) used to mean the whole thing was read into memory, parsed with
     * the UI frozen, uploaded, and only then refused with 413. This refuses
     * first, with numbers in the message.
     *
     * The ceiling is deliberately loose, because `maxBodyChars` counts the
     * compact request BODY in characters while `file.size` counts pretty-
     * printed FILE bytes: UTF-8 CJK is up to 3 bytes per character and an
     * export is written with 2-space indentation. A maximal store this plugin
     * exports is ≈4 MB of file; the ×4 guard (≈10 MB) can never reject it.
     * The cost of the slack is only that a slightly-too-big wrong file still
     * takes the slow 413 path. An older Host that publishes no
     * `maxBodyChars` disables the gate (the Host's own 413 still applies).
     */
    function importSizeVerdict(byteSize, maxBodyChars) {
      if (typeof byteSize !== 'number' || !Number.isFinite(byteSize) || byteSize <= 0) return { ok: true }
      if (typeof maxBodyChars !== 'number' || !(maxBodyChars > 0)) return { ok: true }
      const ceilingBytes = maxBodyChars * 4
      if (byteSize <= ceilingBytes) return { ok: true }
      const mb = (n) => Math.max(1, Math.round(n / 1048576))
      return {
        ok: false,
        message: t('import.tooLarge', { size: mb(byteSize), limit: mb(ceilingBytes) }),
      }
    }

    /**
     * What the budget input should show after a snapshot arrives.
     *
     * A push from another window used to reset budgetText unconditionally
     * inside absorb(), so editing the injection-size field while any other
     * panel saved wiped the half-typed number. While the input is focused the
     * user's draft wins; the committed value re-syncs on blur.
     */
    function nextBudgetText(currentText, incoming, focused) {
      return focused ? currentText : String(incoming)
    }

    /**
     * Reduce a snapshot's injection plan to the values the header meter and
     * the entry badges render. Pinned as a pure export so the fallback math is
     * testable without React.
     *
     * Tolerates an older Host whose snapshot predates the plan fields: the
     * ceiling then falls back to data.budgetChars and there are simply no
     * per-entry marks (included/omitted). Garbage input degrades to zeros
     * instead of throwing mid-render.
     */
    function budgetMeter(snapshot) {
      const inj = snapshot !== null && typeof snapshot === 'object'
        && snapshot.injection !== null && typeof snapshot.injection === 'object'
        ? snapshot.injection : {}
      const data = snapshot !== null && typeof snapshot === 'object'
        && snapshot.data !== null && typeof snapshot.data === 'object'
        ? snapshot.data : {}
      const budget = typeof inj.budget === 'number' && inj.budget > 0
        ? inj.budget
        : (typeof data.budgetChars === 'number' && data.budgetChars > 0 ? data.budgetChars : 0)
      // Measure ONLY the instruction half: on a host that publishes persona
      // profiles, `chars` is the whole section (personas + instructions) while
      // `entryChars` is the budgeted half. Older hosts publish neither field,
      // and there `chars` is already instructions-only, so the fallback is
      // correct on both.
      const entryUsed = typeof inj.entryChars === 'number' && inj.entryChars >= 0
        ? inj.entryChars
        : (typeof inj.chars === 'number' && inj.chars >= 0 ? inj.chars : 0)
      // The Host caps `entryChars + profileChars` against the same `budget`, so
      // measuring `entryChars` alone made the meter understate usage by the
      // whole persona block and read green while the Host was truncating.
      // Counted only alongside `entryChars`: without it the fallback above is
      // already the whole section, and adding profiles again would double-count.
      const profileUsed = typeof inj.entryChars === 'number' && inj.entryChars >= 0
        && typeof inj.profileChars === 'number' && inj.profileChars >= 0
        ? inj.profileChars : 0
      // Measure the budgeted halves, never the whole section: on a host that
      // publishes persona profiles, `chars` is the whole section while
      // `entryChars`/`profileChars` are the two halves the Host caps against
      // `budget`. Falling back to `chars` keeps older hosts (which publish
      // neither half) working.
      //
      // A2's envelope is a third, fixed part of the section: it is reserved
      // against the budget on the Host side, so the meter has to count it or it
      // reads lower than the number the Host actually enforces. Older hosts do
      // not publish it, and add zero.
      const envelopeUsed = typeof inj.envelopeChars === 'number' && inj.envelopeChars >= 0
        ? inj.envelopeChars : 0
      const used = typeof inj.entryChars === 'number' && inj.entryChars >= 0
        ? entryUsed + profileUsed + envelopeUsed
        : (typeof inj.chars === 'number' && inj.chars >= 0 ? inj.chars : 0)
      const countFlagged = (list, wantTruncated) =>
        Array.isArray(list)
          ? list.filter((item) => item !== null && typeof item === 'object'
            && typeof item.id === 'string' && item.id !== ''
            && (wantTruncated ? item.truncated === true : true)).length
          : 0
      const omitted = countFlagged(inj.omitted, false)
      const truncated = countFlagged(inj.included, true)
      const percent = budget > 0 ? Math.min(100, Math.round((used / budget) * 100)) : 0
      // The same rough ratio the budget note quotes; displayed as an ESTIMATE.
      const tokens = Math.round(used * 0.6)
      return { budget, used, omitted, truncated, percent, tokens }
    }

    /**
     * F12: serialize a diagnostic snapshot into plain text for an issue report.
     * Pinned as a pure export so verify.mjs can hold the contract: the dump
     * carries the operational fields (store shape, storage, injection,
     * security, load origin) plus the reporter's environment, and NEVER
     * carries user text — no entry titles, no entry or persona bodies. Paths
     * (including the absolute backup directory) are machine-local but are the
     * whole point of a support dump, so they stay.
     */
    function diagnosticsText(view, env) {
      const sec = (root, name) => (root !== null && typeof root === 'object'
        && root[name] !== null && typeof root[name] === 'object' ? root[name] : {})
      const data = sec(view, 'data')
      const storage = sec(view, 'storage')
      const injection = sec(view, 'injection')
      const security = sec(view, 'security')
      const diagnostics = sec(view, 'diagnostics')
      const environment = env !== null && typeof env === 'object' ? env : {}
      const v = (value) => (value === null || value === undefined ? '' : String(value))
      const count = (value) => (Array.isArray(value) ? String(value.length) : '0')
      return [
        'dsh-instruction-memory diagnostics',
        '--- store ---',
        'version: ' + v(data.version),
        'rev: ' + v(data.rev),
        'enabled: ' + v(data.enabled),
        'budgetChars: ' + v(data.budgetChars),
        'disabledUntil: ' + v(data.disabledUntil),
        'sets: ' + count(data.sets),
        'entries(active set): ' + count(data.entries),
        'profiles(active set): ' + count(data.profiles),
        '--- storage ---',
        'path: ' + v(storage.path),
        'onDisk: ' + v(storage.onDisk),
        'loadedFrom: ' + v(diagnostics.loadedFrom),
        'rev: ' + v(diagnostics.rev),
        'savedAt: ' + (typeof storage.savedAt === 'number' && storage.savedAt > 0 ? new Date(storage.savedAt).toISOString() : ''),
        'migratedFrom: ' + v(storage.migratedFrom),
        'backupDir: ' + v(storage.backupDir),
        'isDefaultBackupDir: ' + v(storage.isDefaultBackupDir),
        'backupPath: ' + v(storage.backupPath),
        'historyDir: ' + v(storage.historyDir),
        'historyCount: ' + v(storage.historyCount),
        'schemaFile: ' + v(storage.schemaFile),
        '--- injection ---',
        'registered: ' + v(injection.registered),
        'muted: ' + v(injection.muted),
        'error: ' + v(injection.error),
        'chars: ' + v(injection.chars),
        'budget: ' + v(injection.budget),
        'pulls(since boot): ' + v(injection.pulls),
        '--- security ---',
        'hostGuarded: ' + v(security.hostGuarded),
        'boundHost: ' + v(security.boundHost),
        '--- errors/warnings ---',
        'storage.error: ' + v(storage.error),
        'storage.warning: ' + v(storage.warning),
        'historyError: ' + v(storage.historyError),
        '--- environment ---',
        'userAgent: ' + v(environment.userAgent),
        'language: ' + v(environment.language),
        'time: ' + v(environment.now),
      ].join('\n')
    }

    /* ---------------- F17: local relevance preview ---------------- */

    /** The most terms one query may be split into; keeps matching cheap. */
    const SIM_MAX_TERMS = 40
    /** Overlap thresholds for the three displayed levels (see relevancePreview). */
    const SIM_LEVEL_HIGH = 18
    const SIM_LEVEL_MID = 7
    /**
     * Field weights. The scenario text ("适用场景") carries the most signal
     * because it is the field the user writes FOR matching; the body counts
     * least (a long instruction mentions many words incidentally).
     */
    const SIM_WEIGHTS = [['when', 3], ['title', 2], ['content', 1]]
    /** Gram-sized function words that carry no signal on their own. */
    const SIM_STOP_GRAMS = new Set([
      '的是', '了的', '什么', '怎么', '如何', '可以', '一个', '一下', '进行', '以及', '或者',
      '如果', '因为', '所以', '但是', '然后', '已经', '需要', '应该', '可能', '我的', '你的',
      '我这', '你那', '就是', '还是', '有没有', '这个', '那个', '时候', '一些', '有点',
    ])

    /**
     * Split a free-text task description into the terms the local preview
     * matches on.
     *
     * CJK has no word boundaries, so a run of CJK is expanded into 3- and
     * 2-character grams (longer grams first, so the specific ones win the term
     * budget); Latin/digit runs become single terms. Deterministic and pure —
     * exported so the heuristic itself is pinnable by tests, and capped so a
     * pasted paragraph cannot turn into thousands of comparisons.
     */
    function relevanceTerms(query) {
      if (typeof query !== 'string') return []
      const text = query.toLowerCase().trim()
      if (text === '') return []
      const terms = []
      const seen = new Set()
      const push = (term) => {
        if (term.length < 2 || seen.has(term) || terms.length >= SIM_MAX_TERMS) return
        seen.add(term)
        terms.push(term)
      }
      for (const chunk of text.split(/[^\p{L}\p{N}]+/u)) {
        if (chunk === '' || terms.length >= SIM_MAX_TERMS) continue
        if (/[\u3400-\u9fff\uf900-\ufaff]/.test(chunk)) {
          for (let size = 3; size >= 2; size -= 1) {
            for (let at = 0; at + size <= chunk.length && terms.length < SIM_MAX_TERMS; at += 1) {
              const gram = chunk.slice(at, at + size)
              if (!SIM_STOP_GRAMS.has(gram)) push(gram)
            }
          }
          // A short CJK chunk as one term too: more specific than its grams.
          if (chunk.length <= 6) push(chunk)
        } else {
          push(chunk)
        }
      }
      return terms
    }

    /**
     * Score every on-demand ("按需" / auto) entry against a task description.
     *
     * This is a LOCAL, LITERAL keyword heuristic — explicitly not a prediction
     * of what the model will do — so the result is used only to highlight
     * entries in the list and to help the user sharpen the 适用场景 field. The
     * score is `Σ term.length × field weight` over the terms that appear
     * literally, which makes a 3-character match in the scenario text outrank
     * a 2-character match in the body.
     *
     * @returns { terms, results, autoTotal } — `results` is ordered by score
     *   descending and contains only entries with a non-zero overlap.
     */
    function relevancePreview(entries, query) {
      const terms = relevanceTerms(query)
      const results = []
      let autoTotal = 0
      if (terms.length === 0) return { terms, results, autoTotal }
      for (const entry of (Array.isArray(entries) ? entries : [])) {
        if (entry === null || typeof entry !== 'object' || entry.mode !== 'auto') continue
        autoTotal += 1
        const fields = {
          when: typeof entry.when === 'string' ? entry.when.toLowerCase() : '',
          title: typeof entry.title === 'string' ? entry.title.toLowerCase() : '',
          content: typeof entry.content === 'string' ? entry.content.toLowerCase() : '',
        }
        let score = 0
        const matched = []
        for (const term of terms) {
          for (const [field, weight] of SIM_WEIGHTS) {
            if (!fields[field].includes(term)) continue
            score += term.length * weight
            if (matched.length < 6 && !matched.includes(term)) matched.push(term)
          }
        }
        if (score <= 0) continue
        results.push({
          id: typeof entry.id === 'string' ? entry.id : '',
          score,
          level: score >= SIM_LEVEL_HIGH ? 'high' : (score >= SIM_LEVEL_MID ? 'mid' : 'low'),
          terms: matched,
          whenEmpty: fields.when.trim() === '',
        })
      }
      results.sort((a, b) => (b.score - a.score) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      return { terms, results, autoTotal }
    }

    /**
     * A useMemo equivalent built on useRef.
     *
     * This module runs against two React instances: the real one inside the DSH
     * web shell, and the minimal stand-in ui-test.mjs drives the panel with,
     * which implements useState / useEffect / useRef only. useMemo is absent
     * there, so the memo is written against useRef — which both provide — with
     * the same reference-comparison semantics, rather than a test-only branch
     * that would leave the shipped path unexercised.
     *
     * @param {Array} deps
     * @param {() => any} compute
     * @returns {any} the cached value
     */
    function useStableMemo(deps, compute) {
      const box = React.useRef(null)
      const previous = box.current
      let fresh = previous === null || previous.deps.length !== deps.length
      if (!fresh) {
        for (let i = 0; i < deps.length; i += 1) {
          if (previous.deps[i] !== deps[i]) {
            fresh = true
            break
          }
        }
      }
      if (fresh) box.current = { deps, value: compute() }
      return box.current.value
    }

    /**
     * Sort, filter and index the entry list ONCE per (snapshot, UI state).
     *
     * All of this used to run inline in the panel's render body, so a keystroke
     * in the search box or a single checkbox toggle re-sorted up to 200 entries
     * and re-lowered every title/body/scenario to scan for the keyword. None of
     * it is expensive on its own; the cost was paying it on every unrelated
     * render. The lower-cased haystack is built per entry, not per keystroke,
     * and the on-demand preview only scores while its panel is open.
     *
     * @param {{entries: Array, sortKey: string, tagFilter: string, modeFilter: string,
     *   statusFilter: string, query: string, simQuery: string, simOpen: boolean}} input
     * @returns {{entries: Array, allTags: string[], visible: Array,
     *   autoEntries: Array, sim: {terms: string[], results: Array, autoTotal: number}}}
     */
    function deriveListState(input) {
      const source = Array.isArray(input.entries) ? input.entries : []
      const copy = source.slice()
      if (input.sortKey === 'updated') {
        copy.sort((a, b) => (b.updatedAt - a.updatedAt) || (b.priority - a.priority))
      } else if (input.sortKey === 'title') {
        copy.sort((a, b) =>
          a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })
          || (b.priority - a.priority)
          || (b.updatedAt - a.updatedAt))
      } else {
        copy.sort((a, b) => (b.priority - a.priority) || (b.updatedAt - a.updatedAt))
      }
      const tagCounts = new Map()
      const haystack = new Map()
      for (const entry of source) {
        const tags = Array.isArray(entry.tags) ? entry.tags : []
        for (const tag of tags) {
          if (typeof tag === 'string' && tag !== '') tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1)
        }
        haystack.set(entry, [
          typeof entry.title === 'string' ? entry.title : '',
          typeof entry.content === 'string' ? entry.content : '',
          typeof entry.when === 'string' ? entry.when : '',
          tags.join(' '),
        ].join(' ').toLowerCase())
      }
      const allTags = [...tagCounts.entries()]
        .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0], undefined, { sensitivity: 'base' }))
        .map(([tag]) => tag)
      // Same predicate order as the inline version: filters first, then the
      // keyword, so a filtered-out entry never pays for the search.
      const keyword = typeof input.query === 'string' ? input.query.trim().toLowerCase() : ''
      const visible = copy.filter((entry) => {
        if (input.tagFilter !== '' && !(Array.isArray(entry.tags) && entry.tags.includes(input.tagFilter))) return false
        if (input.modeFilter !== '' && entry.mode !== input.modeFilter) return false
        if (input.statusFilter === 'enabled' && entry.enabled !== true) return false
        if (input.statusFilter === 'disabled' && entry.enabled !== false) return false
        if (keyword === '') return true
        return (haystack.get(entry) || '').indexOf(keyword) !== -1
      })
      // The card visibility check needs the count even while collapsed, so the
      // candidate list is always built; only scoring is skipped.
      const autoEntries = source.filter((entry) => entry.mode === 'auto' && entry.enabled !== false)
      const sim = input.simOpen === true
        ? relevancePreview(autoEntries, input.simQuery)
        : { terms: [], results: [], autoTotal: 0 }
      return { entries: copy, allTags, visible, autoEntries, sim }
    }

    /**
     * F7's remaining-time line, with its own 1s clock.
     *
     * The tick used to live in the panel's state: it re-rendered (and diffed)
     * the whole settings tree every second for a value nothing ever read, since
     * the text is derived from Date.now() at render time. Scoping it here
     * re-renders one span instead. It also reports expiry, so the pause bar
     * steps aside even when the SSE stream is already dead and no fresh
     * snapshot is coming to flip the flag.
     */
    function MuteCountdown(props) {
      const [, force] = React.useState(0)
      const remaining = Math.max(0, props.until - Date.now())
      const live = remaining > 0
      React.useEffect(() => {
        if (!live) return undefined
        const tick = setInterval(() => force((n) => n + 1), 1000)
        return () => clearInterval(tick)
      }, [live])
      React.useEffect(() => {
        if (live) return
        if (typeof props.onExpired === 'function') props.onExpired()
      }, [live])
      return h('span', null, props.format(remaining))
    }

    /* ---------------- F16: source-mode validation ---------------- */

    /**
     * Live validation for the source editor: syntax plus the cheap shape check
     * the Host will apply anyway (a JSON object, not an array/scalar). It
     * deliberately does NOT try to re-implement the Host's normalisation — the
     * authoritative disclosures (dropped items, corrected options, truncation,
     * version refusal) come back from the save itself, so the panel can never
     * promise something the Host does not do.
     *
     * Past `maxChars` the live parse is skipped: parsing multi-megabyte text on
     * every keystroke would freeze the panel, and the save path still enforces
     * the same ceiling with a readable refusal.
     */
    function sourceParseVerdict(text, maxChars) {
      if (typeof text !== 'string' || text.trim() === '') return { ok: false, message: t('source.empty') }
      if (typeof maxChars === 'number' && maxChars > 0 && text.length > maxChars) {
        return { ok: false, paused: true, message: t('source.truncatedInput', { size: Math.max(1, Math.round(text.length / 10000)) }) }
      }
      let parsed = null
      try {
        parsed = JSON.parse(text)
      } catch (err) {
        return { ok: false, message: t('source.invalid', { detail: String(err && err.message ? err.message : err) }) }
      }
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, message: t('source.notObject') }
      }
      return {
        ok: true,
        message: t('source.valid', {
          entries: Array.isArray(parsed.entries) ? parsed.entries.length : 0,
          profiles: Array.isArray(parsed.profiles) ? parsed.profiles.length : 0,
          sets: Array.isArray(parsed.sets) && parsed.sets.length > 0 ? parsed.sets.length : 1,
        }),
      }
    }

    async function callHost(method, args, options) {
      // A hung host used to pin the panel on 保存中… forever; fail visibly
      // after a generous timeout instead. A caller that knows its request is
      // slow (a feedback send) passes its own budget and its own wording.
      const settings = options !== null && typeof options === 'object' ? options : {}
      const timeoutMs = typeof settings.timeoutMs === 'number' && settings.timeoutMs > 0 ? settings.timeoutMs : 15000
      const controller = typeof AbortController === 'function' ? new AbortController() : null
      const timer = controller !== null ? setTimeout(() => controller.abort(), timeoutMs) : null
      try {
        const response = await fetch(apiEndpoint(), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ method, args: args === undefined ? null : args }),
          signal: controller !== null ? controller.signal : undefined,
        })
        if (!response.ok) {
          // 413/415 carry a readable reason in the JSON body. Reporting only the
          // status code left the user staring at "宿主返回 HTTP 413" with no
          // hint that the import file was simply too large.
          let detail = ''
          try {
            const body = await response.json()
            if (body !== null && typeof body === 'object' && typeof body.message === 'string') detail = body.message
          } catch (err) {
            // A non-JSON error body leaves the status code as the only clue.
          }
          throw new Error(detail === ''
            ? t('err.http', { status: response.status })
            : t('err.httpDetail', { status: response.status, detail }))
        }
        return await response.json()
      } catch (err) {
        if (controller !== null && controller.signal.aborted) {
          throw new Error(typeof settings.timeoutMessage === 'string' && settings.timeoutMessage !== ''
            ? settings.timeoutMessage
            : t('err.timeout'))
        }
        throw err
      } finally {
        if (timer !== null) clearTimeout(timer)
      }
    }

    /**
     * Client-side mirror of the Host's normalizeFeedback. Returns either
     * `{ ok: true, value }` (trimmed) or `{ ok: false, message }` (already
     * translated); the Host re-validates and stays authoritative (a forged
     * request can bypass every check here).
     */
    function feedbackVerdict(type, title, body, contact, limits) {
      const source = limits !== null && typeof limits === 'object' ? limits : FEEDBACK_DEFAULTS
      const maxTitle = typeof source.maxFeedbackTitle === 'number' ? source.maxFeedbackTitle : FEEDBACK_DEFAULTS.maxTitle
      const maxBody = typeof source.maxFeedbackBody === 'number' ? source.maxFeedbackBody : FEEDBACK_DEFAULTS.maxBody
      const maxContact = typeof source.maxFeedbackContact === 'number' ? source.maxFeedbackContact : FEEDBACK_DEFAULTS.maxContact
      const kind = typeof type === 'string' ? type : ''
      if (!FEEDBACK_TYPES.includes(kind)) return { ok: false, message: t('feedback.errType') }
      const cleanTitle = typeof title === 'string' ? title.trim() : ''
      if (cleanTitle === '') return { ok: false, message: t('feedback.errTitle') }
      if (cleanTitle.length > maxTitle) {
        return { ok: false, message: t('feedback.errTitleLong', { max: maxTitle }) }
      }
      const cleanBody = typeof body === 'string' ? body.trim() : ''
      if (cleanBody.length < 5) return { ok: false, message: t('feedback.errBody') }
      if (cleanBody.length > maxBody) {
        return { ok: false, message: t('feedback.errBodyLong', { max: maxBody }) }
      }
      const cleanContact = typeof contact === 'string' ? contact.trim() : ''
      if (cleanContact.length > maxContact) {
        return { ok: false, message: t('feedback.errContact', { max: maxContact }) }
      }
      return { ok: true, value: { type: kind, title: cleanTitle, body: cleanBody, contact: cleanContact } }
    }

    function EntryEditor(props) {
      const draft = props.draft
      const caps = fieldLimitsOf(props.limits)
      const set = (patch) => props.onChange(Object.assign(cloneEntry(draft), patch))
      const children = [
        h('h3', { className: 'im-h', key: 'title' }, draft.id === '' ? t('editor.new') : t('editor.edit')),
        h('div', { key: 't' },
          h('label', { className: 'im-label', htmlFor: 'im-entry-title' }, t('editor.title')),
          h('input', {
            id: 'im-entry-title',
            className: 'im-input',
            value: draft.title,
            maxLength: caps.maxTitle,
            placeholder: t('editor.titlePlaceholder'),
            onChange: (ev) => set({ title: ev.target.value }),
          })),
        h('div', { key: 'c' },
          h('label', { className: 'im-label', htmlFor: 'im-entry-content' }, t('editor.content')),
          h('textarea', {
            id: 'im-entry-content',
            className: 'im-textarea',
            value: draft.content,
            maxLength: caps.maxContent,
            placeholder: t('editor.contentPlaceholder'),
            onChange: (ev) => set({ content: ev.target.value }),
          })),
        h('div', { className: 'im-grid2', key: 'g' },
          h('div', null,
            h('label', { className: 'im-label', htmlFor: 'im-entry-mode' }, t('editor.mode')),
            h('select', {
              id: 'im-entry-mode',
              className: 'im-select',
              value: draft.mode,
              onChange: (ev) => set({ mode: ev.target.value }),
            },
              h('option', { value: 'always' }, t('editor.modeAlways')),
              h('option', { value: 'auto' }, t('editor.modeAuto')))),
          h('div', null,
            h('label', { className: 'im-label', htmlFor: 'im-entry-priority' }, t('editor.priority')),
            h('select', {
              id: 'im-entry-priority',
              className: 'im-select',
              value: String(draft.priority),
              onChange: (ev) => set({ priority: Number(ev.target.value) }),
            },
              h('option', { value: '2' }, t('priority.high')),
              h('option', { value: '1' }, t('priority.normal')),
              h('option', { value: '0' }, t('priority.low'))))),
      ]
      if (draft.mode === 'auto') {
        children.push(h('div', { key: 'w' },
          h('label', { className: 'im-label', htmlFor: 'im-entry-when' }, t('editor.when')),
          h('input', {
            id: 'im-entry-when',
            className: 'im-input',
            value: draft.when,
            maxLength: caps.maxWhen,
            placeholder: t('editor.whenPlaceholder'),
            onChange: (ev) => set({ when: ev.target.value }),
          })))
      }
      if (draft.mode === 'auto') {
        children.push(h('div', { key: 'tr' },
          h('label', { className: 'im-label', htmlFor: 'im-entry-triggers' }, t('editor.triggers')),
          h(TagInput, {
            inputId: 'im-entry-triggers',
            tags: Array.isArray(draft.triggers) ? draft.triggers : [],
            limits: props.limits,
            kind: 'triggers',
            disabled: props.busy,
            onChange: (next) => set({ triggers: next }),
          })))
      }
      children.push(h('div', { key: 'tags' },
        h('label', { className: 'im-label', htmlFor: 'im-entry-tags' }, t('tags.label')),
        h(TagInput, {
          inputId: 'im-entry-tags',
          tags: draft.tags,
          limits: props.limits,
          disabled: props.busy,
          onChange: (next) => set({ tags: next }),
        })))
      children.push(h('div', { className: 'im-row-wrap', key: 'a' },
        h('button', { className: 'im-btn im-btn-primary', disabled: props.busy, onClick: props.onSave },
          props.busy ? t('editor.saving') : t('editor.save')),
        h('button', { className: 'im-btn', disabled: props.busy, onClick: props.onCancel }, t('editor.cancel')),
        h('span', { className: 'im-spacer' }),
        h('span', { className: 'im-meta' }, t('editor.hint'))))
      return h('div', { className: 'im-card' }, children)
    }

    /**
     * Tag chips editor for one entry. Tags live only on this panel (they are
     * never injected). Committing (Enter / comma / semicolon / blur) parses the
     * typed text through parseTagInput and merges de-duplicated tags up to the
     * shared cap; Backspace on an empty box removes the last chip.
     */
    function TagInput(props) {
      const [text, setText] = React.useState('')
      const tags = Array.isArray(props.tags) ? props.tags : []
      const kind = props.kind === 'triggers' ? 'triggers' : 'tags'
      const caps = capsFor(props.limits, kind)
      const merge = (pieces) => {
        const merged = []
        for (const tag of [...tags, ...pieces]) {
          if (!merged.includes(tag)) merged.push(tag)
        }
        props.onChange(merged.slice(0, caps.maxTags))
      }
      const commit = () => {
        const parsed = parseTagInput(text, props.limits, kind)
        if (parsed.length > 0) merge(parsed)
        setText('')
      }
      const remove = (tag) => {
        props.onChange(tags.filter((candidate) => candidate !== tag))
      }
      return h('div', null,
        tags.length > 0
          ? h('div', { className: 'im-entry-tags' },
            tags.map((tag) => h('span', { className: 'im-chip', key: tag },
              tag,
              h('button', {
                type: 'button', className: 'im-chip-x', disabled: props.disabled,
                // A lone "×" is not an accessible name: a screen reader
                // announces it as "times" with no idea which tag it removes.
                'aria-label': t('tags.remove', { tag }),
                title: t('tags.remove', { tag }),
                onClick: () => remove(tag),
              }, '×'))))
          : null,
        h('input', {
          id: props.inputId,
          className: 'im-input',
          value: text,
          disabled: props.disabled,
          maxLength: caps.maxTagLength,
          placeholder: t('tags.placeholder'),
          onChange: (ev) => {
            const v = ev.target.value
            if (/[,，;；\n\r]/.test(v)) {
              // A separator commits the pending text as chips immediately.
              // v is the input's full new value (it already contains what was
              // typed before the separator) — do NOT prepend `text`, that
              // duplicated it ("b" + "b," -> "bb").
              const parsed = parseTagInput(v, props.limits, kind)
              if (parsed.length > 0) merge(parsed)
              setText('')
            } else {
              setText(v.slice(0, caps.maxTagLength))
            }
          },
          onKeyDown: (ev) => {
            if (ev.key === 'Enter') {
              ev.preventDefault()
              commit()
            } else if (ev.key === 'Backspace' && text === '' && tags.length > 0) {
              remove(tags[tags.length - 1])
            }
          },
          onBlur: commit,
        }),
        h('div', { className: 'im-meta' },
          kind === 'triggers'
            ? t('triggers.hint', { max: caps.maxTags, len: caps.maxTagLength })
            : t('tags.hint', { max: caps.maxTags, len: caps.maxTagLength })))
    }

    /**
     * Entry body with an explicit 展开/收起 toggle. The collapsed cap lives in
     * CSS (max-height + overflow:hidden), so whether overflow actually happens
     * is measured from the DOM — a short body renders no toggle at all.
     */
    function EntryBody(props) {
      const bodyRef = React.useRef(null)
      const [overflowing, setOverflowing] = React.useState(false)
      const [open, setOpen] = React.useState(false)
      React.useEffect(() => {
        const el = bodyRef.current
        if (el !== null && el !== undefined) setOverflowing(el.scrollHeight > el.clientHeight + 1)
      }, [props.text])
      return h('div', null,
        h('div', { className: 'im-body' + (open ? ' im-body-open' : ''), ref: bodyRef }, props.text),
        overflowing ? h('button', {
          type: 'button',
          className: 'im-more',
          'aria-expanded': open,
          onClick: () => setOpen(!open),
        }, open ? t('body.collapse') : t('body.expand')) : null)
    }

    /** How long the undo bar keeps its offer alive after a confirmed delete. */
    const UNDO_TTL_MS = 10000

    /**
     * Editor for one "用户形象" (facts about the user). Deliberately minimal:
     * a single-line name and a multi-line description. Save is disabled while
     * both are blank (the Host would reject that anyway). The enable toggle
     * lives on the card, not here: the editor edits content, the card decides
     * whether the persona is used.
     */
    function ProfileEditor(props) {
      const limits = props.limits || {}
      const maxName = typeof limits.maxProfileName === 'number' ? limits.maxProfileName : 40
      const maxContent = typeof limits.maxProfileContent === 'number' ? limits.maxProfileContent : 4000
      const set = (patch) => props.onChange(Object.assign({}, props.draft, patch))
      const canSave = (props.draft.name.trim() !== '' || props.draft.content.trim() !== '')
      return h('div', { className: 'im-editor im-profiles' },
        h('div', null,
          h('label', { className: 'im-label', htmlFor: 'im-profile-name' }, t('profiles.name')),
          h('input', {
            id: 'im-profile-name',
            className: 'im-input',
            value: props.draft.name,
            maxLength: maxName,
            placeholder: t('profiles.namePlaceholder'),
            disabled: props.busy,
            onChange: (ev) => set({ name: ev.target.value }),
          })),
        h('div', null,
          h('label', { className: 'im-label', htmlFor: 'im-profile-content' }, t('profiles.content')),
          h('textarea', {
            id: 'im-profile-content',
            className: 'im-textarea',
            rows: 6,
            value: props.draft.content,
            maxLength: maxContent,
            placeholder: t('profiles.contentPlaceholder'),
            disabled: props.busy,
            onChange: (ev) => set({ content: ev.target.value }),
          })),
        h('div', { className: 'im-row-wrap' },
          h('button', {
            className: 'im-btn im-btn-primary',
            disabled: props.busy || !canSave,
            onClick: props.onSave,
          }, props.busy ? t('profiles.saving') : t('editor.save')),
          h('button', { className: 'im-btn', disabled: props.busy, onClick: props.onCancel }, t('editor.cancel'))))
    }

    function InstructionPanel() {
      const [view, setView] = React.useState(null)
      const [error, setError] = React.useState('')
      const [notice, setNotice] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [draft, setDraft] = React.useState(null)
      // The persona editor draft (null = closed). Independent of the entry
      // draft: editing an instruction never closes an open persona and vice
      // versa is handled by closing one when opening the other (see handlers).
      const [profileDraft, setProfileDraft] = React.useState(null)
      // Latest live values of the two editor drafts. switchSet's success
      // callback is a closure created at click time; between the click and the
      // response landing, a draft can still be opened (the busy flag only
      // re-renders on the next pass), so the callback must read the drafts
      // through refs to see what is REALLY open when the switch lands — a
      // stale `draft === null` would leave the old set's form on screen.
      const draftRef = React.useRef(null)
      draftRef.current = draft
      const profileDraftRef = React.useRef(null)
      profileDraftRef.current = profileDraft
      const [budgetText, setBudgetText] = React.useState('')
      // Latest live value of the draft, because the SSE onmessage closure below
      // is created once and must not read a stale first-render budgetText.
      const budgetTextRef = React.useRef('')
      budgetTextRef.current = budgetText
      const [showPreview, setShowPreview] = React.useState(false)
      const [query, setQuery] = React.useState('')
      const [undo, setUndo] = React.useState(null)
      // F2: tag/mode/status filters ('' = all) and the list sort key.
      const [tagFilter, setTagFilter] = React.useState('')
      const [modeFilter, setModeFilter] = React.useState('')
      const [statusFilter, setStatusFilter] = React.useState('')
      const [sortKey, setSortKey] = React.useState('priority')
      // F3: bulk-select mode and the chosen entry ids in it.
      const [batchMode, setBatchMode] = React.useState(false)
      const [selected, setSelected] = React.useState([])
      // The bulk "add tags" input. `window.prompt` is the fast path on a plain
      // browser, but Electron REPLACES it with a function that throws
      // ("prompt() is not supported.") — typeof still says 'function', so a
      // type guard cannot catch it. `batchTagOpen` is the fallback form, shown
      // whenever prompt is missing OR throws.
      const [batchTagOpen, setBatchTagOpen] = React.useState(false)
      const [batchTagText, setBatchTagText] = React.useState('')
      // F13: the set form (null = closed). One small inline form serves create,
      // rename and duplicate, because all three are "type a name and confirm".
      const [setForm, setSetForm] = React.useState(null)
      // F16: source mode holds its own draft + the rev the draft was read at.
      // Capturing the rev at READ time is what makes an external write in
      // between a conflict instead of a silent overwrite of someone else's edit.
      const [sourceMode, setSourceMode] = React.useState(false)
      const [sourceText, setSourceText] = React.useState('')
      const [sourceBaseRev, setSourceBaseRev] = React.useState(undefined)
      const [sourceVerdict, setSourceVerdict] = React.useState(null)
      // The body ceiling for the live check, mirrored into a ref so the
      // debounced effect never has to depend on the snapshot object.
      const sourceCeilingRef = React.useRef(0)
      // The source text as of the last read/save: openSource compares the
      // live draft against this to decide whether re-entering source mode
      // needs a discard confirmation.
      const sourceBaselineRef = React.useRef('')
      // F17: the local relevance preview.
      const [simOpen, setSimOpen] = React.useState(false)
      const [simQuery, setSimQuery] = React.useState('')
      // F14: the history list is fetched lazily, on first expand.
      const [historyOpen, setHistoryOpen] = React.useState(false)
      const [history, setHistory] = React.useState(null)
      const [historyBusy, setHistoryBusy] = React.useState(false)
      // F12: the diagnostics card is collapsed by default; a failed automatic
      // copy parks the dump here so it can be selected manually instead of
      // pretending the copy happened.
      const [diagOpen, setDiagOpen] = React.useState(false)
      const [diagFallback, setDiagFallback] = React.useState(null)
      /** Export JSON rendered in-panel when the runtime has no download path. */
      const [exportFallback, setExportFallback] = React.useState(null)
      /**
       * S4 (1.6.5): the rendered export holds the WHOLE store — every set and
       * every persona — and it used to stay on screen until the user closed it.
       * That put the full memory into the task-switcher thumbnail and any screen
       * share, and on Android ≤ 9 into a clipboard any app could read. It now
       * clears itself after a few minutes and on unmount; copying still works
       * immediately.
       */
      const EXPORT_FALLBACK_TTL_MS = 180000
      const exportFallbackTimerRef = React.useRef(null)
      const stageExportFallback = (text) => {
        setExportFallback(text)
        if (exportFallbackTimerRef.current !== null) clearTimeout(exportFallbackTimerRef.current)
        exportFallbackTimerRef.current = setTimeout(() => {
          exportFallbackTimerRef.current = null
          setExportFallback(null)
        }, EXPORT_FALLBACK_TTL_MS)
      }
      const clearExportFallback = () => {
        if (exportFallbackTimerRef.current !== null) {
          clearTimeout(exportFallbackTimerRef.current)
          exportFallbackTimerRef.current = null
        }
        setExportFallback(null)
      }
      React.useEffect(() => () => {
        if (exportFallbackTimerRef.current !== null) {
          clearTimeout(exportFallbackTimerRef.current)
          exportFallbackTimerRef.current = null
        }
      }, [])
      /**
       * A confirmation waiting for an in-panel answer (1.6.4).
       *
       * DSH Go's WebView cannot show `window.confirm` and answers `false`
       * instead, so every destructive action used to fall into "the user said
       * no" and do nothing at all — no delete, no import, no restore, and not
       * even the "this runtime has no dialog" hint. When the dialog is
       * untrustworthy the question is parked here and rendered as a row with
       * 【确认】/【取消】; the action keeps working, one tap later.
       */
      /**
       * 1.6.7 (A4): a QUEUE, not a single slot.
       *
       * `pendingConfirm` used to be one slot: a second question arriving before
       * the first was answered OVERWROTE it, so the user saw one bar, clicked
       * 【确认】, and the action that ran was the second one. Losing a question
       * is annoying; running a different destructive action than the one you
       * read is the failure mode that matters.
       *
       * The bar still shows one question at a time (head of the queue); the
       * rest wait their turn.
       */
      const [pendingConfirms, setPendingConfirms] = React.useState([])
      const pendingConfirm = pendingConfirms.length > 0 ? pendingConfirms[0] : null
      /**
       * R2 (1.6.5) / 1.6.7 (A4): one activation runs THAT question's action once.
       *
       * It stores the id of the parked question that was just fired, not a
       * boolean. With a queue a boolean has two wrong answers: keeping it
       * `true` locks the NEXT question out (its button stays disabled forever,
       * because nothing re-arms it once the queue advances), and resetting it on
       * every dequeue lets a double tap fire two DIFFERENT deletes. An id
       * compares equal only against the same question.
       */
      const confirmFiringRef = React.useRef(null)
      const confirmSeqRef = React.useRef(0)
      /**
       * The single confirmation entry point (1.6.5 contract).
       *
       * It ALWAYS answers "the caller should stop": with a working dialog it runs
       * `action` itself; without one it parks the question and runs `action` when
       * the user confirms in the panel; on "no" it does nothing. There is no
       * path where the caller has to run the action as well, and no replay of a
       * handler — the 1.6.4 design ("return false means you continue, and the
       * closure is only used to replay the handler") is what made entry delete a
       * silent no-op on desktop and, later, what made a leftover approval leak
       * into the next action with the same wording.
       *
       * So every call site is a bare `confirmThen(...)` followed by `return`:
       * the guard always stops the caller, and the action body exists in
       * exactly one place.
       */
      const confirmThen = (message, action) => {
        const ask = askConfirm(message)
        if (ask === CONFIRM_YES) {
          void action()
          return
        }
        if (ask === CONFIRM_UNAVAILABLE) {
          /**
           * 1.6.9 (queue bound): the queue must not grow without end.
           *
           * 1.6.7 turned the single pending slot into a queue so a second
           * question could not overwrite the first. It also made the queue
           * UNBOUNDED: on a surface where `confirm` is untrusted (the Android
           * WebView, or a desktop shell that suppresses dialogs), every click
           * on a destructive control appends another question plus its action
           * closure. The bar shows the head, so the operator sees one question
           * while N wait behind it — and has to answer N times to clear the
           * bar. Each entry also pins whatever its closure captured (an entry
           * copy, a File handle), so the growth is not free.
           *
           * Past the ceiling the question is REFUSED rather than dropped: a
           * silent drop would look exactly like the no-op this guard exists to
           * prevent. The refusal is visible and actionable.
           */
          if (pendingConfirms.length >= MAX_PENDING_CONFIRMS) {
            setError(t('confirm.queueFull', { max: MAX_PENDING_CONFIRMS }))
            return
          }
          // A fresh question gets a fresh id, so the one-shot firing guard
          // (R2) still distinguishes "the same question twice" from "the next
          // question" (1.6.7 A4).
          confirmSeqRef.current += 1
          setPendingConfirms((queue) => (queue.length >= MAX_PENDING_CONFIRMS
            ? queue
            : queue.concat([{ message, action, id: confirmSeqRef.current }])))
        }
        // 1.6.7 (A3): NO return value.
        //
        // 1.6.5 answered `true` from every branch, which made the value pure
        // noise — and the 1.6.4 P0 ("click delete → confirm → nothing happens")
        // was exactly a call site that read it as a boolean. Call sites now
        // read `confirmThen(...)` followed by `return`: the guard always stops
        // the caller, and the action exists in one place. `lint.mjs` refuses
        // the call inside `if (...)` / `? :` / an assignment / `return`, so the
        // old shape cannot come back unnoticed.
      }
      /** True once the event stream has failed long enough to stop pretending. */
      const [liveDown, setLiveDown] = React.useState(false)
      // Feedback form: closed by default so the settings card stays compact.
      // The draft lives in the panel (not in a child) because the send handler
      // needs the same values the inputs show, and keeping them here survives
      // an SSE snapshot absorb while the user is typing.
      const [feedbackOpen, setFeedbackOpen] = React.useState(false)
      const [feedbackType, setFeedbackType] = React.useState('bug')
      const [feedbackTitle, setFeedbackTitle] = React.useState('')
      const [feedbackBody, setFeedbackBody] = React.useState('')
      const [feedbackContact, setFeedbackContact] = React.useState('')
      const [feedbackBusy, setFeedbackBusy] = React.useState(false)
      const [feedbackError, setFeedbackError] = React.useState('')
      const [feedbackSent, setFeedbackSent] = React.useState('')
      // F7: the pause menu (null-state boolean). The countdown that used to
      // live here as a panel-wide 1s tick now lives in MuteCountdown, so a live
      // pause re-renders one line instead of the whole settings tree.
      const [pauseMenuOpen, setPauseMenuOpen] = React.useState(false)
      // Bumped once when the countdown reaches zero: the panel then re-renders
      // and the pause bar yields to the normal control even without a snapshot.
      const [, setMuteExpired] = React.useState(0)
      // F18: the backup-location draft (focused-input protection like budget).
      const [backupText, setBackupText] = React.useState('')
      const backupTextRef = React.useRef('')
      backupTextRef.current = backupText
      const backupFocusedRef = React.useRef(false)
      const importInputRef = React.useRef(null)
      const restoreInputRef = React.useRef(null)
      // Whether the budget input is being edited right now. A live SSE push
      // from another window must not replace the number under the cursor;
      // the ref (not state) is read inside absorb so no re-render is needed.
      const budgetFocusedRef = React.useRef(false)
      // The latest snapshot this panel has absorbed. The SSE effect runs once
      // (empty deps), so it cannot read the `view` state of a later render —
      // the ref is how its frames are compared against what is on screen.
      const viewRef = React.useRef(null)

      /**
       * Re-render on locale switches. t() reads the active locale at call
       * time, so a fresh render re-translates everything; the same tick also
       * covers a locale service adopted after this panel mounted (a runtime
       * without ctx.inject, or one that publishes the service late).
       */
      const [, bumpLocale] = React.useState(0)
      React.useEffect(() => {
        const svc = peekLocaleService()
        if (svc !== null) adoptLocaleService(svc)
        return onLocaleChange(() => bumpLocale((v) => v + 1))
      }, [])

      /**
       * The undo bar is an offer with a shelf life: it lapses on its own
       * UNDO_TTL_MS after the delete, so a stale offer never outlives the
       * deletion it refers to. The deadline is stamped into the bar state, not
       * computed here, so the countdown starts at delete time and survives
       * re-renders (including the SSE absorb of our own delete).
       */
      React.useEffect(() => {
        if (undo === null) return undefined
        const timer = setTimeout(() => setUndo(null), Math.max(0, undo.expires - Date.now()))
        return () => clearTimeout(timer)
      }, [undo])

      // F7: tick once per second while a pause is live so the remaining-time
      // text counts down. The interval exists only while muted — the cleanup
      // clears it the moment the snapshot says otherwise. This effect sits
      // BEFORE the early returns (a hook skipped by a conditional return would
      // desync the hook order); it reads the snapshot through `view` because
      // the derived `injection` does not exist yet up here. The tick value
      // itself is only a re-render trigger; the rendered remaining time is
      // computed from Date.now() at render time (see below).
      const mutedNow = view !== null && view.injection !== null && typeof view.injection === 'object'
        && view.injection.muted === true
      React.useEffect(() => {
        if (!mutedNow) return
        // A pause started from ANOTHER window replaces the menu row; the open
        // flag must not resurface when the row returns after expiry.
        setPauseMenuOpen(false)
      }, [mutedNow])

      /**
       * The whole list derivation (sort, tag index, filter, keyword scan,
       * on-demand preview), memoised on the snapshot and the UI inputs that
       * feed it. It sits before the early returns because hooks cannot be
       * called conditionally — a null view simply derives empty lists.
       */
      const derivedList = useStableMemo([view, sortKey, tagFilter, modeFilter, statusFilter, query, simQuery, simOpen],
        () => deriveListState({
          entries: view !== null && view.data !== null && typeof view.data === 'object'
            && Array.isArray(view.data.entries)
            ? view.data.entries
            : [],
          sortKey,
          tagFilter,
          modeFilter,
          statusFilter,
          query,
          simQuery,
          simOpen,
        }))

      /**
       * F16 live validation, debounced: parsing on every keystroke would stall
       * the panel on a multi-megabyte paste, and 250 ms is below the threshold
       * where typing feels unsynced. The verdict is advisory — the authoritative
       * answer (including every correction the loader makes) comes from the
       * save itself.
       *
       * The ceiling comes through a ref, and the deps are only [sourceMode,
       * sourceText]: a new snapshot object arrives on every push (and the
       * ceiling never changes), so depending on the view would re-arm the timer
       * on every frame and the verdict would visibly lag the typing.
       */
      React.useEffect(() => {
        if (!sourceMode) return undefined
        const timer = setTimeout(() => {
          setSourceVerdict(sourceParseVerdict(sourceText, sourceCeilingRef.current))
        }, 250)
        return () => clearTimeout(timer)
      }, [sourceMode, sourceText])

      /**
       * The rev of the snapshot this panel is currently rendering. Sent back as
       * baseRev on every mutation so the Host can refuse a write built on a
       * stale view (another window or process changed the store in between)
       * instead of letting it overwrite blindly. Undefined against an older
       * Host whose snapshot carries no rev — JSON.stringify drops the key, so
       * the request stays byte-identical to what that Host expects.
       */
      const revOfFrom = (snapshot) => (snapshot !== null && typeof snapshot === 'object'
        && snapshot.data !== null && typeof snapshot.data === 'object'
        && typeof snapshot.data.rev === 'number'
        ? snapshot.data.rev
        : undefined)
      // The LIVE snapshot, through the ref — not the render-scoped `view`.
      // absorb() is also called from the SSE effect, which is registered once
      // (deps []), so its closure holds the FIRST render's absorb and with it
      // the first render's `view` (null). Reading `view` here made the
      // out-of-order guard below accept every pushed snapshot, which is exactly
      // the SSE-vs-POST race its comment promises to drop.
      const revOf = () => revOfFrom(viewRef.current)

      function absorb(result) {
        const normalized = normalizeResult(result)
        if (normalized === null) {
          // Never fail silently: the previous version returned here, leaving the
          // panel on its loading state forever with no error to act on.
          setError(t('err.unrecognized'))
          return
        }
        // Out-of-order responses: an older request can resolve after a newer one
        // (an SSE-triggered refresh racing a POST reply) and would restore a
        // stale snapshot over fresher data. rev only ever increases, so a
        // snapshot older than the one already rendered is dropped. Equal revs
        // are still absorbed — they are the same state.
        const nextRev = revOfFrom(normalized.snapshot)
        const currentRev = revOf()
        if (typeof nextRev === 'number' && typeof currentRev === 'number' && nextRev < currentRev) return
        setView(normalized.snapshot)
        viewRef.current = normalized.snapshot
        // Keep the user's in-progress budget edit when a push arrives while
        // the input is focused; re-sync only once editing is not active. The
        // ref is the live draft — absorb may run from the SSE closure created
        // on the first render.
        setBudgetText(nextBudgetText(budgetTextRef.current, normalized.snapshot.data.budgetChars, budgetFocusedRef.current))
        // The backup-location field follows the same rule as the budget input:
        // a push from another window never rewrites what is being typed.
        setBackupText(nextBudgetText(backupTextRef.current,
          typeof normalized.snapshot.data.backupDir === 'string' ? normalized.snapshot.data.backupDir : '',
          backupFocusedRef.current))
        if (!normalized.ok && normalized.message) {
          setError(normalized.message)
          setNotice('')
        } else {
          setError('')
          setNotice(normalized.message)
        }
      }

      // A single boolean was cleared by whichever request finished first, which
      // re-enabled every button while other requests were still in flight.
      const pendingRef = React.useRef(0)
      // The panel can be unmounted while a request is in flight; setState after
      // unmount is a no-op in React 18 but it also loses the error the user
      // needed to see. Track disposal so late responses are dropped.
      const disposedRef = React.useRef(false)
      React.useEffect(() => () => { disposedRef.current = true }, [])

      async function send(method, args) {
        pendingRef.current += 1
        setBusy(true)
        try {
          const result = await callHost(method, args)
          if (disposedRef.current) return null
          absorb(result)
          return result
        } catch (err) {
          if (!disposedRef.current) setError(String(err && err.message ? err.message : err))
          return null
        } finally {
          pendingRef.current = Math.max(0, pendingRef.current - 1)
          if (pendingRef.current === 0 && !disposedRef.current) setBusy(false)
        }
      }

      // ---- F3 bulk actions: one request, one host-side transaction ----

      /** Selected ids that still exist in the latest snapshot. */
      const liveSelected = () => selected.filter((id) => data.entries.some((entry) => entry.id === id))

      function toggleSelected(id) {
        setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
      }

      function exitBatch() {
        setBatchMode(false)
        setSelected([])
        closeBatchTags()
      }

      function closeBatchTags() {
        setBatchTagOpen(false)
        setBatchTagText('')
      }

      async function doBatch(op, value, fixedIds) {
        // S2 (1.6.5): the in-panel confirmation replays this handler, so the
        // selection could change between the question and the answer ("delete
        // 3 entries" then deleting N). The parked action carries its own ids.
        const ids = Array.isArray(fixedIds) ? fixedIds : liveSelected()
        if (ids.length === 0) {
          setError(t('batch.noneSelected'))
          return
        }
        // The delete confirmation lives at the CALLER (the batch toolbar), not
        // here: 1.6.5's contract runs the action from inside confirmThen, so a
        // confirm inside this function would ask again on the replay.
        const result = await send('batch', { op, ids, value, baseRev: revOf() })
        if (result !== null && result.ok === true && op === 'delete') {
          // Drop deleted ids from the selection; other ops keep it so several
          // bulk actions can be chained (e.g. set priority, then disable).
          setSelected((prev) => prev.filter((id) => !ids.includes(id)))
        }
      }

      /** Parse a raw tag string and fire the bulk op. Returns false when empty. */
      function commitBatchTags(raw) {
        const tags = parseTagInput(raw === undefined || raw === null ? '' : String(raw), view.limits)
        if (tags.length === 0) {
          setError(t('batch.tagEmpty'))
          return false
        }
        setError('')
        void doBatch('add-tags', tags)
        return true
      }

      /**
       * Bulk "add tags": `window.prompt` when the runtime really implements it,
       * the inline form otherwise. See batchTagOutcome() for why `typeof` alone
       * cannot make that call. The wrapper (rather than passing `window.prompt`
       * by value) keeps `this === window`, which WebIDL operations require.
       */
      function batchAddTags() {
        const ids = liveSelected()
        if (ids.length === 0) {
          setError(t('batch.noneSelected'))
          return
        }
        const ask = typeof window.prompt === 'function'
          ? (message, initial) => window.prompt(message, initial)
          : null
        const outcome = batchTagOutcome(ask, t('batch.tagPrompt', { count: ids.length }), {
          // A WebView without onJsPrompt answers `null` instantly and shows no
          // dialog: that is "cannot ask", not "the user said no".
          nullMeansUnavailable: isAndroidWebView(),
        })
        if (outcome.kind === 'cancel') return
        if (outcome.kind === 'answer') {
          if (commitBatchTags(outcome.text)) closeBatchTags()
          return
        }
        setError('')
        setBatchTagOpen(true)
      }

      // ---- User persona ("用户形象") handlers ----

      async function saveProfileDraft() {
        if (profileDraft === null) return
        if (profileDraft.name.trim() === '' && profileDraft.content.trim() === '') return
        const result = await send('save-profile', { profile: cloneProfile(profileDraft), baseRev: revOf() })
        if (result !== null && result.ok === true) setProfileDraft(null)
      }

      function toggleProfile(profile) {
        if (busy) return
        const next = cloneProfile(profile)
        next.enabled = !profile.enabled
        void send('save-profile', { profile: next, baseRev: revOf() })
      }

      function editProfile(profile) {
        if (busy) return
        // The two editors are mutually exclusive so the panel stays legible.
        setDraft(null)
        setProfileDraft(cloneProfile(profile))
        setError('')
      }

      function removeProfile(profile, confirmed) {
        if (busy) return
        if (confirmed !== true) {
          confirmThen(t('profiles.confirmDelete', {
            name: profile.name !== '' ? profile.name : t('profiles.untitled'),
          }), () => removeProfile(profile, true))
          return
        }
        void send('delete-profile', { id: profile.id, baseRev: revOf() })
      }

      // ---- F13 instruction sets ----

      /** Switch the active set. The one click that changes what is injected. */
      function switchSet(id) {
        if (busy || id === '') return
        // A switch closes every open form. The entry editor has always asked
        // before discarding; the persona editor did not, so a typed persona was
        // silently discarded while the entry form next to it would have asked.
        const openProfile = profileDraftRef.current
        if (openProfile !== null
          && profileIsDirty(openProfile, view !== null && Array.isArray(view.data.profiles) ? view.data.profiles : [])
          && !confirmDiscard()) return
        void send('set-active-set', { id, baseRev: revOf() }).then((result) => {
          // A switch invalidates any list selection: the ids belong to the set
          // that is no longer displayed.
          if (result !== null && result.ok === true) {
            setSelected([])
            setUndo(null)
            // Batch mode exists to act on listed ids; after a switch it would
            // act on ids from the wrong set, so it leaves with the selection.
            setBatchMode(false)
            // An editor left open across a switch is a form full of the OLD
            // set's content that would save into the NEW set. The server-side
            // cross-set guard means no data is lost, but the form itself is a
            // lie — so it closes with the switch, and the user is told. The
            // refs (not the closure state) say whether anything was open.
            setDraft(null)
            setProfileDraft(null)
            if (draftRef.current !== null || profileDraftRef.current !== null) {
              const base = typeof result.message === 'string' && result.message !== ''
                ? result.message + '；'
                : ''
              setNotice(base + t('sets.draftsClosed'))
            }
          }
        })
      }

      function submitSetForm() {
        if (setForm === null || busy) return
        const name = setForm.name.trim()
        if (name === '') {
          setError(t('sets.nameEmpty'))
          return
        }
        const call = setForm.mode === 'create'
          ? send('save-set', { set: { id: '', name }, baseRev: revOf() })
          : (setForm.mode === 'rename'
            ? send('save-set', { set: { id: setForm.id, name }, baseRev: revOf() })
            : send('duplicate-set', { id: setForm.id, name, baseRev: revOf() }))
        void call.then((result) => {
          if (result !== null && result.ok === true) setSetForm(null)
        })
      }

      function removeSet(set, confirmed) {
        if (busy) return
        if (set.active === true) {
          setError(t('sets.deleteActive'))
          return
        }
        if (confirmed !== true) {
          confirmThen(t('sets.deleteConfirm', { name: set.name, entries: set.entries, profiles: set.profiles }),
            () => removeSet(set, true))
          return
        }
        void send('delete-set', { id: set.id, baseRev: revOf() })
      }

      // ---- F14 version history ----

      async function loadHistory() {
        setHistoryBusy(true)
        try {
          const result = await callHost('history-list', null)
          const normalized = normalizeResult(result)
          if (normalized === null || result.history === undefined || result.history === null) {
            setError(t('err.unrecognized'))
            return
          }
          setHistory({ dir: String(result.history.dir || ''), items: Array.isArray(result.history.items) ? result.history.items : [] })
        } catch (err) {
          setError(String(err && err.message ? err.message : err))
        } finally {
          setHistoryBusy(false)
        }
      }

      function toggleHistory() {
        const next = !historyOpen
        setHistoryOpen(next)
        // Fetch on first expand (and on every expand after a write, so the list
        // matches the store the panel is showing).
        if (next) void loadHistory()
      }

      function rollbackTo(item, confirmed) {
        if (busy) return
        // Restoring makes the Host read a whole file; a snapshot far larger
        // than any real store is refused BEFORE the user confirms an operation
        // that cannot succeed.
        const sizeVerdict = importSizeVerdict(Number(item.bytes),
          view !== null && view.limits !== null && typeof view.limits === 'object' ? view.limits.maxBodyChars : undefined)
        if (!sizeVerdict.ok) {
          setError(sizeVerdict.message)
          return
        }
        if (confirmed !== true) {
          const when = new Date(item.epoch).toLocaleString()
          confirmThen(t('history.restoreConfirm', { time: when, rev: item.rev, name: item.name }),
            () => rollbackTo(item, true))
          return
        }
        void send('history-restore', { name: item.name, baseRev: revOf() }).then((result) => {
          if (result !== null && result.ok === true) void loadHistory()
        })
      }

      function removeSnapshot(item, confirmed) {
        if (busy) return
        if (confirmed !== true) {
          confirmThen(t('history.deleteConfirm'), () => removeSnapshot(item, true))
          return
        }
        void send('history-delete', { name: item.name }).then((result) => {
          if (result !== null && result.ok === true) void loadHistory()
        })
      }

      // ---- 反馈邮件 ----

      function toggleFeedback() {
        const next = !feedbackOpen
        setFeedbackOpen(next)
        setFeedbackError('')
        if (!next) setFeedbackSent('')
      }

      function clearFeedback() {
        setFeedbackType('bug')
        setFeedbackTitle('')
        setFeedbackBody('')
        setFeedbackContact('')
        setFeedbackError('')
        setFeedbackSent('')
      }

      /**
       * Send one report. The host validates again, enforces its own ceiling and
       * a cool-down, and decides the recipient from configuration — the panel
       * only supplies text plus the presentation facts (locale / time zone /
       * user agent). The error log deliberately carries the same reason the
       * user sees: a send failure is a configuration or network problem, and
       * the console is where a maintainer will look for it.
       */
      async function submitFeedback() {
        if (feedbackBusy) return
        const verdict = feedbackVerdict(feedbackType, feedbackTitle, feedbackBody, feedbackContact, view !== null ? view.limits : null)
        if (!verdict.ok) {
          setFeedbackSent('')
          setFeedbackError(verdict.message)
          return
        }
        setFeedbackBusy(true)
        setFeedbackError('')
        setFeedbackSent('')
        const nav = typeof navigator !== 'undefined' && navigator !== null ? navigator : {}
        let timezone = ''
        try {
          timezone = typeof Intl === 'object' && Intl !== null && typeof Intl.DateTimeFormat === 'function'
            ? String(Intl.DateTimeFormat().resolvedOptions().timeZone || '')
            : ''
        } catch (err) {
          timezone = ''
        }
        try {
          const result = await callHost('send-feedback', {
            type: verdict.value.type,
            title: verdict.value.title,
            body: verdict.value.body,
            contact: verdict.value.contact,
            locale: typeof nav.language === 'string' ? nav.language : '',
            userAgent: typeof nav.userAgent === 'string' ? nav.userAgent : '',
            timezone,
          }, {
            timeoutMs: FEEDBACK_SEND_TIMEOUT_MS,
            timeoutMessage: t('feedback.timeout', { seconds: Math.round(FEEDBACK_SEND_TIMEOUT_MS / 1000) }),
          })
          if (result === null || typeof result !== 'object' || result.ok !== true) {
            const message = result !== null && typeof result === 'object' && typeof result.message === 'string' && result.message !== ''
              ? result.message
              : t('feedback.failed')
            setFeedbackError(message)
            console.error('[instruction-memory] feedback failed:', message)
            return
          }
          setFeedbackSent(t('feedback.sent'))
          setFeedbackType('bug')
          setFeedbackTitle('')
          setFeedbackBody('')
          setFeedbackContact('')
        } catch (err) {
          const detail = String(err && err.message ? err.message : err)
          setFeedbackError(t('feedback.failedDetail', { detail }))
          console.error('[instruction-memory] feedback request failed:', detail)
        } finally {
          setFeedbackBusy(false)
        }
      }

      // ---- F16 source mode ----

      async function openSource() {
        if (busy) return
        if (draft !== null || profileDraft !== null) {
          setError(t('source.editorOpen'))
          return
        }
        // Re-entering source mode must not silently discard an unsaved source
        // draft: sourceText survives 退出源码模式 and reloadSource, and the
        // button stays reachable while source mode is open. The baseline is
        // the text as of the last read/save, so an untouched draft reopens
        // without friction.
        if (sourceText !== sourceBaselineRef.current && !confirmDiscard()) return
        try {
          const result = await callHost('read-source', null)
          if (result === null || typeof result !== 'object' || typeof result.source !== 'string') {
            // A refusal carries a reason (e.g. the file declares a newer format
            // version, so source mode is paused) — show THAT, not a generic
            // "unrecognized data".
            setError(result !== null && typeof result === 'object' && typeof result.message === 'string' && result.message !== ''
              ? result.message
              : t('err.unrecognized'))
            return
          }
          setSourceText(result.source)
          sourceBaselineRef.current = result.source
          setSourceBaseRev(revOfFrom(result.snapshot))
          setSourceVerdict(null)
          setSourceMode(true)
          setShowPreview(false)
          setSimOpen(false)
          setError('')
          setNotice('')
        } catch (err) {
          setError(String(err && err.message ? err.message : err))
        }
      }

      function reloadSource() {
        if (askConfirm(t('source.reloadConfirm'), 'allow') !== CONFIRM_YES) return
        void openSource()
      }

      function saveSource() {
        if (busy) return
        void send('write-source', { text: sourceText, baseRev: sourceBaseRev }).then((result) => {
          if (result === null) return
          // A conflict response carries the FRESH snapshot. Keeping the old
          // baseRev made every retry conflict again against a rev the Host had
          // already told us about — an unwinnable loop with no way forward.
          const freshRev = revOfFrom(result.snapshot)
          if (typeof freshRev === 'number') setSourceBaseRev(freshRev)
          if (result.ok !== true) return
          // The draft now matches the committed store, so the rev it is based
          // on must move with it — otherwise the very next save would be
          // refused as a conflict against our own write.
          sourceBaselineRef.current = sourceText
          void loadHistory()
        })
      }

      // ---- F18 backup location ----

      function applyBackupDir() {
        if (busy) return
        void send('set-options', { backupDir: backupText, baseRev: revOf() })
      }

      function exportToDir() {
        if (busy) return
        void send('export-to-dir', null)
      }

      // ---- A4 legacy location: detected at boot, adopted only on request ----
      //
      // The Host no longer writes a store it finds at the startup directory into
      // memory.json on its own. That path had no fence and no user in the loop,
      // so anything able to drop a JSON file there could become the user's
      // long-lived instructions. These two actions are the only way in.

      function adoptLegacy() {
        if (busy) return
        void send('adopt-legacy', { baseRev: revOf(), confirm: true })
      }

      function dismissLegacy() {
        if (busy) return
        void send('dismiss-legacy', null)
      }

      // ---- F14 whole-store restore (the "replace" door import does not open) ----

      async function handleRestoreFile(file, confirmed) {
        try {
          // 1.6.5 contract: confirmThen runs the action itself, so the replay
          // carries `confirmed` to skip this block instead of re-asking.
          if (confirmed !== true) {
            confirmThen(t('restore.confirm'), () => handleRestoreFile(file, true))
            return
          }
          const text = typeof file.text === 'function'
            ? await file.text()
            : await new Promise((resolve, reject) => {
              const reader = new FileReader()
              reader.onload = () => resolve(String(reader.result))
              reader.onerror = () => reject(reader.error)
              reader.readAsText(file)
            })
          let payload
          try {
            payload = JSON.parse(text)
          } catch (err) {
            setError(t('import.notJson', { detail: String(err && err.message ? err.message : err) }))
            return
          }
          await send('restore-data', { payload, baseRev: revOf(), confirm: true })
        } catch (err) {
          setError(String(err && err.message ? err.message : err))
        }
      }

      // ---- F12 diagnostics copy ----

      function copyDiagnostics() {
        if (view === null) return
        const text = diagnosticsText(view, {
          userAgent: typeof navigator !== 'undefined' && navigator.userAgent !== undefined ? String(navigator.userAgent) : '',
          language: typeof navigator !== 'undefined' && navigator.language !== undefined ? String(navigator.language) : '',
          now: new Date().toISOString(),
        })
        const clipboard = typeof navigator !== 'undefined' && navigator.clipboard
          && typeof navigator.clipboard.writeText === 'function' ? navigator.clipboard : null
        if (clipboard !== null) {
          clipboard.writeText(text).then(() => setNotice(t('diag.copied')), () => fallbackCopyDiagnostics(text))
          return
        }
        fallbackCopyDiagnostics(text)
      }

      /**
       * The webview may ship neither the async clipboard API nor
       * document.execCommand; then the only honest move is to surface the dump
       * in a selectable textarea instead of pretending the copy happened.
       */
      function fallbackCopyDiagnostics(text) {
        try {
          const area = document.createElement('textarea')
          area.value = text
          area.setAttribute('readonly', '')
          const host = document.body || document.head
          if (host && typeof host.appendChild === 'function') host.appendChild(area)
          if (typeof area.select === 'function') area.select()
          // execCommand may THROW (not merely return false); the detached
          // helper must leave the DOM on every path.
          let ok = false
          try {
            ok = typeof document.execCommand === 'function' && document.execCommand('copy') === true
          } finally {
            if (host && typeof host.removeChild === 'function' && area.parentNode === host) host.removeChild(area)
          }
          if (ok) {
            setNotice(t('diag.copied'))
            return
          }
          throw new Error('copy rejected')
        } catch {
          setDiagFallback(text)
        }
      }

      /**
       * Is this an Android WebView (as opposed to a normal browser or Electron)?
       *
       * The distinction matters because a WebView can answer `typeof
       * window.prompt === 'function'` and still never show a dialog, and it can
       * expose `<a download>` while having no download pipeline behind it. Both
       * fail silently, so the panel has to detect the environment and take the
       * in-page route instead of pretending the browser feature exists.
       */
      function isAndroidWebView() {
        try {
          // A6 (1.6.4): the bridge is a PROTOCOL-level signal, the UA is a
          // guess. The old predicate said "may report a stock Chromium UA" and
          // then relied on `Android && !Chrome/` — which a stock Chromium UA
          // fails. If the island bridge is present we are inside DSH Go,
          // whatever the UA claims; the UA check stays as the secondary hint
          // for the first paint, before the channel is injected.
          if (hasIslandBridge()) return true
          return looksLikeAndroidWebView()
        } catch {
          return false
        }
      }

      /**
       * The Electron desktop shell.
       *
       * `dsh-app://` is the protocol the renderer is loaded from, so this is a
       * direct observation rather than a user-agent guess — until 1.6.3 the
       * panel had NO desktop branch at all: every export fell through to the
       * generic `blob:` download, while the host's `will-download` handler only
       * recognises `#dsh-download=` URLs and leaves the rest to Chromium's
       * default policy, which the page cannot observe. That is why the desktop
       * export now also offers the in-panel copy instead of claiming a file.
       */
      function isDesktopShell() {
        try {
          if (typeof location === 'undefined' || typeof location.protocol !== 'string') return false
          // The renderer's own protocol: an unmistakeable observation.
          if (location.protocol === 'dsh-app:') return true
          /**
           * 1.6.7 (B2): the desktop host ALSO serves the same profile over
           * `http://127.0.0.1:PORT`, and that is how the panel is usually
           * opened (the Web GUI URL this session runs against is exactly that
           * shape). Judging only `dsh-app:` therefore missed the desktop
           * surface on the http entry: the export fell through to the generic
           * `export.saved` ("requested a save") and the guaranteed in-panel
           * copy was never offered, even though this IS the shell whose
           * `will-download` handler cannot confirm a blob.
           *
           * The extra test is loopback host + an Electron user agent, which
           * only the shell presents. A plain browser on the same loopback URL
           * keeps the ordinary browser branch, so the message stays accurate
           * there.
           */
          const host = typeof location.hostname === 'string' ? location.hostname : ''
          const loopback = host === '127.0.0.1' || host === 'localhost'
            || host === '[::1]' || host === '::1'
          if (!loopback) return false
          const agent = typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string'
            ? navigator.userAgent
            : ''
          return agent.indexOf('Electron') !== -1
        } catch {
          return false
        }
      }

      /**
       * Hand `text` to the DSH Go island bridge in UTF-8-byte-bounded chunks.
       *
       * `sent` means only "postMessage did not throw". The stock DSH Go build
       * has no `save` branch in `parseIslandMessage` (`island_messages.dart`:
       * an unknown `t` returns null and is dropped), so 1.6.4 no longer treats
       * this as "a file exists": the caller keeps the in-panel JSON on screen
       * and the notice says "requested", not "saved".
       */
      async function sendToAppBridge(text, name) {
        try {
          const bridge = typeof window !== 'undefined' ? window.DshGoIsland : undefined
          if (bridge === undefined || bridge === null || typeof bridge.postMessage !== 'function') {
            return { sent: false, chunks: 0 }
          }
          const id = 'im-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
          // R3 (1.6.5): budget the ESCAPED frame, not the raw bytes — the shell
          // counts UTF-16 units of the decoded JSON, and `"`/`\`/control chars
          // inflate well past any raw-byte budget.
          const chunks = splitForBridge(text, name, id)
          for (let i = 0; i < chunks.length; i += 1) {
            bridge.postMessage(JSON.stringify({
              t: 'save', id, name, data: chunks[i], last: i === chunks.length - 1,
            }))
          }
          return { sent: true, chunks: chunks.length }
        } catch {
          return { sent: false, chunks: 0 }
        }
      }

      async function doExport() {
        try {
          const result = await callHost('export-data', null)
          if (result === null || typeof result !== 'object' || result.export === undefined || result.export === null) {
            setError(t('export.failed'))
            return
          }
          const text = JSON.stringify(result.export, null, 2) + '\n'
          const fileName = 'dsh-instruction-memory-' + new Date().toISOString().slice(0, 10) + '.json'
          // A5 (1.6.4): an export carries EVERY set and every persona, while the
          // panel itself deliberately shows only the active set. Say what left
          // the machine instead of implying "your current view".
          const exported = result.export.data !== null && typeof result.export.data === 'object'
            ? result.export.data
            : {}
          const counts = {
            sets: Array.isArray(exported.sets) ? exported.sets.length : 1,
            entries: Array.isArray(exported.entries) ? exported.entries.length : 0,
            profiles: Array.isArray(exported.profiles) ? exported.profiles.length : 0,
          }
          // Inside DSH Go the app CAN write the file — but only if the shell
          // implements the `save` message, which the stock build does not.
          const bridge = await sendToAppBridge(text, fileName)
          if (bridge.sent) {
            stageExportFallback(text)
            setNotice(t('export.bridgeHint', { chunks: bridge.chunks, sets: counts.sets, entries: counts.entries, profiles: counts.profiles }))
            return
          }
          /**
           * A WebView can expose `<a download>` and still have nowhere to put
           * the bytes: Android only saves when the embedding app implements a
           * DownloadListener, and Chromium's WebView cannot hand it a `blob:`.
           * The click then produces no file, no error, and no second chance (the
           * object URL is revoked a second later), so Android takes the in-panel
           * route unconditionally.
           */
          if (isAndroidWebView() || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
            stageExportFallback(text)
            setNotice(t('export.androidHint', { sets: counts.sets, entries: counts.entries, profiles: counts.profiles }))
            return
          }
          const blob = new Blob([text], { type: 'application/json' })
          const url = URL.createObjectURL(blob)
          const link = document.createElement('a')
          link.href = url
          link.download = fileName
          document.body.appendChild(link)
          link.click()
          if (link.parentNode !== null) link.parentNode.removeChild(link)
          setTimeout(() => { URL.revokeObjectURL(url) }, 1000)
          if (isDesktopShell()) {
            // The desktop host cannot confirm this landed: its download handler
            // only claims `#dsh-download=` URLs, and a blob click is Chromium's
            // business. Offer the guaranteed route and say what was attempted.
            stageExportFallback(text)
            setNotice(t('export.desktopHint'))
          } else {
            setNotice(t('export.saved'))
          }
        } catch (err) {
          setError(String(err && err.message ? err.message : err))
        }
      }

      async function handleImportFile(file, confirmed) {
        try {
          const verdict = importSizeVerdict(
            file && typeof file.size === 'number' ? file.size : NaN,
            view !== null && view.limits ? view.limits.maxBodyChars : undefined,
          )
          if (!verdict.ok) {
            setError(verdict.message)
            return
          }
          const text = typeof file.text === 'function'
            ? await file.text()
            : await new Promise((resolve, reject) => {
              const reader = new FileReader()
              reader.onload = () => resolve(String(reader.result))
              reader.onerror = () => reject(reader.error)
              reader.readAsText(file)
            })
          let payload
          try {
            payload = JSON.parse(text)
          } catch (err) {
            setError(t('import.notJson', { detail: String(err && err.message ? err.message : err) }))
            return
          }
          // 1.6.1: import asks before merging; 1.6.5's contract runs the action
          // from inside confirmThen, so the replay carries `confirmed` and skips
          // this block rather than re-asking.
          if (confirmed !== true) {
            confirmThen(t('import.confirm'), () => handleImportFile(file, true))
            return
          }
          await send('import-data', { payload, baseRev: revOf(), confirm: true })
        } catch (err) {
          setError(String(err && err.message ? err.message : err))
        }
      }

      React.useEffect(() => {
        let alive = true
        callHost('state', null).then(
          (result) => { if (alive) absorb(result) },
          (err) => { if (alive) setError(String(err && err.message ? err.message : err)) },
        )
        return () => { alive = false }
      }, [])

      /**
       * Live updates: the Host streams a fresh snapshot over SSE whenever the
       * store changes underneath this panel — another window on the same host,
       * another process sharing the file, or a hand-edited memory.json. Our
       * own writes come back the same way; sameSnapshot drops that echo so a
       * just-shown success notice survives. EventSource reconnects by itself
       * (the Host asks for a 5s retry), and without it the panel still works
       * off 重新载入 — a dead stream degrades to manual refresh, never to an
       * error the user has to dismiss.
       */
      React.useEffect(() => {
        if (typeof EventSource !== 'function') return
        // `?lite=1`: the Host then answers with `{ rev, lite: true }` instead
        // of a whole snapshot (up to ~3.4 MB at the 200 × 6,000-character cap,
        // pushed to every open panel on every save). A Host that predates the
        // flag ignores the query string and keeps sending full frames — the
        // branch below still accepts those, so the negotiation is additive and
        // one-way: neither side has to know the other's version.
        const source = new EventSource(apiEndpoint('?lite=1'))
        let alive = true
        let refreshing = false
        let missed = false
        /** Consecutive stream errors; reset by any successful frame. */
        let failures = 0
        let down = false
        /**
         * Monotonic frame counter carried by lite frames. `rev` only moves when
         * the store is WRITTEN, so a snapshot that changed without a write (the
         * F7 pause expiring, an external hand-edit that keeps its rev) used to
         * produce a frame identical to the last one and the panel stayed stale
         * for the rest of the session. `null` means the Host predates the field
         * and the rev comparison alone drives the refetch.
         */
        let lastSeq = null
        const refresh = () => {
          // One refetch at a time. A frame that arrives mid-flight means the
          // store moved again, and is re-checked after this response lands —
          // dropping it outright could leave the panel one revision behind.
          if (refreshing) { missed = true; return }
          refreshing = true
          callHost('state', null).then((result) => {
            refreshing = false
            if (!alive) return
            absorb(result)
            if (missed) { missed = false; refresh() }
          }, (err) => {
            refreshing = false
            if (!alive) return
            if (missed) { missed = false; refresh() }
            else if (err) setError(String(err && err.message ? err.message : err))
          })
        }
        source.onmessage = (ev) => {
          failures = 0
          if (down) {
            down = false
            setLiveDown(false)
          }
          try {
            const pushed = JSON.parse(ev.data)
            if (pushed !== null && typeof pushed === 'object' && pushed.lite === true) {
              const current = viewRef.current
              const seq = typeof pushed.seq === 'number' ? pushed.seq : null
              const moved = seq !== null && lastSeq !== null && seq !== lastSeq
              if (seq !== null) lastSeq = seq
              // A null view used to be ignored here on the assumption that the
              // initial POST `state` is always in flight. When that request
              // failed, nothing ever refetched and the panel stayed on its
              // loading text for the rest of the session. A lite frame proves
              // the Host is alive, so it is a safe trigger to retry.
              if (current === null) refresh()
              else if (current.data !== null && current.data.rev !== pushed.rev) refresh()
              else if (moved) refresh()
              return
            }
            if (sameSnapshot(pushed, viewRef.current)) return
            absorb(pushed)
          } catch {
            // A malformed frame is dropped; the next frame, or 重新载入, catches up.
          }
        }
        /**
         * Android kills the WebView renderer, expires the session cookie or
         * freezes the page in Doze; EventSource then retries every 5 s forever
         * and the panel shows stale data as if it were live. Six consecutive
         * failures (≈30 s) is past any transient blip, so say so and let the
         * user reload — the stream keeps retrying, and the next frame that
         * lands clears the warning.
         */
        source.onerror = () => {
          failures += 1
          if (!down && failures >= 6) {
            down = true
            setLiveDown(true)
          }
        }
        return () => { alive = false; source.close() }
      }, [])

      if (view === null) {
        return h('div', { className: 'im-root' },
          h('div', { className: 'im-empty' }, error === '' ? t('panel.loading') : error),
          error === ''
            ? null
            : h('div', { className: 'im-row im-row-end' },
              h('button', { type: 'button', className: 'im-btn', onClick: () => { setError(''); send('state', null) } }, t('panel.retry'))))
      }

      if (draft !== null) {
        return h('div', { className: 'im-root' },
          h(EntryEditor, {
            draft,
            busy,
            // `limits` is computed below for the main branch; the editor is an
            // early return, so read the snapshot directly (fieldLimitsOf falls
            // back per field for an older Host).
            limits: view.limits || null,
            onChange: setDraft,
            onCancel: () => {
              if (draftIsDirty(draft, view.data.entries) && !confirmDiscard()) return
              setDraft(null); setError('')
            },
            onSave: () => {
              if (busy) return
              if (draft.title.trim() === '' && draft.content.trim() === '') {
                setError(t('editor.needTitleOrContent'))
                return
              }
              const commit = (baseRev, allowOverwrite) => {
                void send('save-entry', { entry: draft, baseRev }).then((result) => {
                  if (result === null) return
                  if (result.ok === true) { setDraft(null); setError(''); return }
                  // The Host refuses a write built on a stale rev and answers
                  // with the fresh snapshot (already absorbed into the view).
                  // Retrying on our own would replace the other window's edit
                  // with this draft — a silent overwrite. Ask first, and only
                  // then retry against the rev we just learned.
                  if (result.conflict === true && !allowOverwrite) {
                    // S6 (1.6.5): the 'allow' fallback meant "no dialog → treat
                    // as yes", so on a WebView a CRLF-less confirm refusal turned
                    // into a silent overwrite of the other window's edit. This is
                    // the only allow-fallback that can destroy someone else's
                    // work, so it asks properly like every durable action.
                    const overwrite = () => commit(revOf(), true)
                    confirmThen(t('editor.conflictOverwrite'), overwrite)
                  }
                })
              }
              commit(revOf(), false)
            },
          }),
          // The editor is an early return, so it must render its OWN error
          // line: without this, a blank save (or a conflict / failed write)
          // set the message and showed the user nothing at all.
          error !== '' ? h('div', { className: 'im-err', role: 'alert' }, error) : null)
      }

      const data = view.data
      // Older hosts can hand over snapshots without storage/limits; fall back
      // instead of throwing mid-render.
      const storage = view.storage || {}
      const limits = view.limits || {
        minBudget: 800, maxBudget: 40000, maxEntries: 200, maxProfiles: 50,
        maxSets: 20, maxSetName: 30, maxHistory: 20, maxBackupDir: 512,
      }
      // The feedback ceilings only exist on a Host that ships the feedback
      // route; an older Host hands over limits without them, so the form falls
      // back to the same defaults the validator uses.
      const feedbackMax = {
        title: typeof limits.maxFeedbackTitle === 'number' ? limits.maxFeedbackTitle : FEEDBACK_DEFAULTS.maxTitle,
        body: typeof limits.maxFeedbackBody === 'number' ? limits.maxFeedbackBody : FEEDBACK_DEFAULTS.maxBody,
        contact: typeof limits.maxFeedbackContact === 'number' ? limits.maxFeedbackContact : FEEDBACK_DEFAULTS.maxContact,
      }
      // Mirrored for the debounced source check (see its effect above): reading
      // it here keeps the effect's dependency list down to the text itself.
      sourceCeilingRef.current = typeof limits.maxBodyChars === 'number' ? limits.maxBodyChars : 0
      const injection = view.injection || { registered: false, chars: 0, error: null }
      // F12: the security block is optional (older Host) and then means "no
      // known problem" — an absent field must not manufacture a warning.
      const security = view.security !== null && typeof view.security === 'object'
        ? view.security
        : { hostGuarded: true, boundHost: '', writeGate: 'fence' }
      // List order is display-only and never changes what the Host injects
      // (the injection order is decided host-side). Sorting, filtering and the
      // keyword scan all happen once, inside the memoised deriveListState.
      const entries = derivedList.entries
      const activeCount = data.entries.filter((e) => e.enabled && e.content !== '').length
      // Persona profiles, in stored order (stable injection order). Old hosts
      // simply have no array.
      const profiles = Array.isArray(data.profiles) ? data.profiles : []
      const activeProfiles = profiles.filter((p) => p.enabled === true && p.content !== '').length
      // Prefer the Host's rendered size (includes the shared header); fall
      // back to a local sum for hosts that do not publish the field yet.
      const profileChars = injection && typeof injection === 'object' && typeof injection.profileChars === 'number'
        ? injection.profileChars
        : profiles.reduce((n, p) => n + (p.enabled === true && p.content ? p.name.length + p.content.length + 5 : 0), 0)
      // Every tag actually in use, most frequent first (then name), for the
      // tag filter row.
      const allTags = derivedList.allTags
      // Budget usage + per-entry marks straight from the Host's injection plan.
      // Older hosts simply publish none of these fields: the meter falls back
      // to data.budgetChars and the maps stay empty.
      const meter = budgetMeter(view)
      /**
       * F13: the set list. A newer Host publishes the derived block (with
       * per-set counts and the active flag); an older one only has
       * data.sets/activeSetId, so the fallback builds the same shape with
       * zeroed counts rather than hiding the switcher.
       */
      const setsBlock = view.sets !== null && typeof view.sets === 'object' ? view.sets : null
      // A Host from before F13 publishes neither sets nor activeSetId; the set
      // UI is then simply absent instead of showing a made-up single set.
      const setsCapable = typeof data.activeSetId === 'string' && data.activeSetId !== ''
      const fallbackSets = setsCapable
        ? (Array.isArray(data.sets) && data.sets.length > 0
          ? data.sets
          : [{ id: data.activeSetId, name: t('sets.section') }])
        : []
      const setsList = setsBlock !== null && Array.isArray(setsBlock.list)
        ? setsBlock.list
        : fallbackSets.map((set) => ({
          id: set.id,
          name: set.name,
          active: set.id === data.activeSetId,
          entries: set.id === data.activeSetId ? data.entries.length : 0,
          profiles: set.id === data.activeSetId ? data.profiles.length : 0,
        }))
      const setsActiveId = setsBlock !== null && typeof setsBlock.activeId === 'string' ? setsBlock.activeId : data.activeSetId
      const setTotalEntries = setsBlock !== null && setsBlock.total && typeof setsBlock.total.entries === 'number'
        ? setsBlock.total.entries
        : data.entries.length
      const activeSetName = (setsList.find((set) => set.id === setsActiveId) || {}).name || ''
      // F17: the local preview scores the ACTIVE set's on-demand entries.
      // Disabled entries can never be injected, so scoring them as 预演 hits
      // would mislead — they are excluded from the preview entirely.
      const autoEntries = derivedList.autoEntries
      const sim = derivedList.sim
      const simById = new Map(sim.results.map((hit) => [hit.id, hit]))
      const omittedById = new Map()
      const truncatedById = new Map()
      /**
       * Persona budget marks, from the same plan. `injection.profiles` lists
       * every persona that actually reached the prompt, with `truncated` when
       * the ceiling cut it; an enabled persona MISSING from that list was
       * dropped whole. Both were published by the Host and never read here, so
       * the panel kept showing full text the model never received.
       */
      const renderedProfileById = new Map()
      const truncatedProfileById = new Map()
      {
        const planItems = injection && typeof injection === 'object' ? injection : {}
        for (const item of Array.isArray(planItems.omitted) ? planItems.omitted : []) {
          if (item !== null && typeof item === 'object' && typeof item.id === 'string') omittedById.set(item.id, item)
        }
        for (const item of Array.isArray(planItems.included) ? planItems.included : []) {
          if (item !== null && typeof item === 'object' && item.truncated === true && typeof item.id === 'string') {
            truncatedById.set(item.id, item)
          }
        }
        for (const item of Array.isArray(planItems.profiles) ? planItems.profiles : []) {
          if (item !== null && typeof item === 'object' && typeof item.id === 'string') {
            renderedProfileById.set(item.id, item)
            if (item.truncated === true) truncatedProfileById.set(item.id, item)
          }
        }
      }
      const keyword = query.trim().toLowerCase()
      const filtersActive = tagFilter !== '' || modeFilter !== '' || statusFilter !== ''
      // Filters and keyword were applied in one pass inside deriveListState.
      const visible = derivedList.visible

      const dotClass = injection.error
        ? 'im-dot im-dot-err'
        : (injection.registered ? 'im-dot im-dot-on' : 'im-dot im-dot-off')
      const dotText = injection.error
        ? injection.error
        : (injection.registered
          ? t('status.mounted', { chars: injection.chars })
          : (activeCount === 0 ? t('status.notMountedEmpty') : t('status.notMounted')))
      // F12: display-only rows. Every value comes straight from the snapshot;
      // a missing field (older Host) degrades to （无） instead of throwing
      // mid-render.
      const diagValue = (value) => (value === null || value === undefined || value === '' ? t('diag.none') : String(value))
      const diagYesNo = (value) => (value === true ? t('diag.yes') : t('diag.no'))
      const diagRow = (label, value) => h('div', { className: 'im-meta' }, label + '：' + value)
      const diagLoadedFrom = view.diagnostics !== null && typeof view.diagnostics === 'object'
        ? view.diagnostics.loadedFrom
        : null
      const diagRev = view.diagnostics !== null && typeof view.diagnostics === 'object'
        && typeof view.diagnostics.rev === 'number'
        ? view.diagnostics.rev
        : (data.rev || 0)
      // F7: the pause decision itself belongs to the host (injection.muted);
      // the countdown below is display-only. The remaining time is computed
      // from the clock AT RENDER TIME — a stale tick value could be days old
      // (the interval only runs while a pause is live), which would inflate
      // the first frame of a later pause. The 1s interval exists purely to
      // trigger re-renders; at zero the bar yields back to the normal control.
      const muted = injection.muted === true
      const disabledUntil = typeof data.disabledUntil === 'number' && Number.isFinite(data.disabledUntil)
        ? data.disabledUntil
        : 0
      const muteRemainingMs = muted ? Math.max(0, disabledUntil - Date.now()) : 0
      const muteRemainingText = (ms) => {
        const totalSec = Math.max(0, Math.round(ms / 1000))
        const hh = Math.floor(totalSec / 3600)
        const mm = Math.floor((totalSec % 3600) / 60)
        const ss = totalSec % 60
        return hh > 0 ? t('mute.remainingH', { h: hh, m: mm }) : t('mute.remainingMs', { m: mm, s: ss })
      }
      const endOfToday = () => {
        const d = new Date()
        d.setHours(24, 0, 0, 0)
        return d.getTime()
      }
      function pauseFor(ms) {
        if (busy || typeof ms !== 'number' || !(ms > 0)) return
        setPauseMenuOpen(false)
        void send('set-options', { disabledUntil: Date.now() + ms, baseRev: revOf() })
      }
      function resumePause() {
        if (busy) return
        setPauseMenuOpen(false)
        void send('set-options', { disabledUntil: 0, baseRev: revOf() })
      }

      // Feedback is the first row of the settings card so it is immediately
      // visible; source mode keeps its own header and never reaches it.
      const feedbackCard = h('div', { key: 'feedback', className: 'im-feedback' },
        h('div', { className: 'im-feedback-head' },
          h('span', { className: 'im-section-title' }, t('feedback.section')),
          h('span', { className: 'im-spacer' }),
          h('button', {
            className: feedbackOpen ? 'im-btn' : 'im-btn im-btn-primary',
            disabled: busy,
            onClick: toggleFeedback,
          }, feedbackOpen ? t('feedback.hide') : t('feedback.show'))),
        // A10 (1.6.4): the feedback path needs SMTP credentials from the
        // environment (`DSH_INSTRUCTION_MEMORY_FEEDBACK_SMTP_HOST` and the
        // secret), and the DSH Go shell clears the environment. The button
        // would fail every time, so on the phone it explains itself instead.
        feedbackOpen && isAndroidWebView()
          ? h('div', { className: 'im-meta', key: 'feedback-mobile' }, t('feedback.mobileUnavailable'))
          : null,
        feedbackOpen && !isAndroidWebView()
          ? h('div', { className: 'im-feedback-form' },
            h('div', { className: 'im-meta' }, t('feedback.intro')),
            h('div', { className: 'im-grid2' },
              h('div', null,
                h('label', { className: 'im-label', htmlFor: 'im-feedback-type' }, t('feedback.typeLabel')),
                h('select', {
                  id: 'im-feedback-type',
                  className: 'im-select',
                  value: feedbackType,
                  disabled: feedbackBusy,
                  onChange: (ev) => setFeedbackType(String(ev.target.value)),
                },
                  h('option', { value: 'bug' }, t('feedback.typeBug')),
                  h('option', { value: 'suggestion' }, t('feedback.typeSuggestion')),
                  h('option', { value: 'other' }, t('feedback.typeOther')))),
              h('div', null,
                h('label', { className: 'im-label', htmlFor: 'im-feedback-contact' }, t('feedback.contactLabel')),
                h('input', {
                  id: 'im-feedback-contact',
                  className: 'im-input',
                  type: 'text',
                  value: feedbackContact,
                  maxLength: feedbackMax.contact,
                  placeholder: t('feedback.contactPlaceholder'),
                  disabled: feedbackBusy,
                  onChange: (ev) => setFeedbackContact(String(ev.target.value)),
                }))),
            h('div', null,
              h('label', { className: 'im-label', htmlFor: 'im-feedback-title' }, t('feedback.titleLabel')),
              h('input', {
                id: 'im-feedback-title',
                className: 'im-input',
                type: 'text',
                value: feedbackTitle,
                maxLength: feedbackMax.title,
                placeholder: t('feedback.titlePlaceholder'),
                disabled: feedbackBusy,
                onChange: (ev) => setFeedbackTitle(String(ev.target.value)),
              })),
            h('div', null,
              h('label', { className: 'im-label', htmlFor: 'im-feedback-body' }, t('feedback.bodyLabel')),
              h('textarea', {
                id: 'im-feedback-body',
                className: 'im-textarea',
                value: feedbackBody,
                maxLength: feedbackMax.body,
                placeholder: t('feedback.bodyPlaceholder'),
                disabled: feedbackBusy,
                onChange: (ev) => setFeedbackBody(String(ev.target.value)),
              })),
            h('div', { className: 'im-meta' }, t('feedback.hint')),
            // Send failures are shown next to the form and never replace the
            // panel-wide error line: a mail problem must not look like a
            // storage problem.
            feedbackError !== '' ? h('div', { className: 'im-err' }, feedbackError) : null,
            feedbackSent !== '' ? h('div', { className: 'im-ok' }, feedbackSent) : null,
            h('div', { className: 'im-feedback-actions' },
              h('button', {
                className: 'im-btn im-btn-primary',
                disabled: feedbackBusy,
                onClick: () => { void submitFeedback() },
              }, feedbackBusy ? t('feedback.sending') : t('feedback.send')),
              h('button', {
                className: 'im-btn',
                disabled: feedbackBusy,
                onClick: clearFeedback,
              }, t('feedback.clear'))))
          : null)

      const header = h('div', { className: 'im-card', key: 'head' },
        feedbackCard,
        // F12: the non-loopback warning stays high in the panel — directly
        // under the feedback entry — so it cannot be missed.
        // Two different situations, two different texts: with the host fence
        // attached the route is NOT open to the LAN (it needs a signed-in
        // browser session), so claiming "no authentication" would be a false
        // alarm. `authFence` is what the route itself checked on this request.
        security.hostGuarded === false
          ? h('div', { className: 'im-hostwarn', key: 'hostwarn' },
            security.authFence === true
              ? t('diag.hostWarnFence', { host: security.boundHost !== '' ? security.boundHost : '?' })
              : security.trustedHostCount > 0
                ? t('diag.hostWarnTrusted', { host: security.boundHost !== '' ? security.boundHost : '?', count: security.trustedHostCount })
                : t('diag.hostWarn', { host: security.boundHost !== '' ? security.boundHost : '?' }))
          : null,
        // 1.6.3: a fence-less profile refuses every mutating method by default,
        // so a save button would fail only AFTER the user typed. Say it before.
        security.writeGate === 'refused'
          ? h('div', { className: 'im-hostwarn', key: 'writewarn' }, t('diag.writeRefused'))
          : null,
        h('div', { className: 'im-row im-master-row' },
          h('div', null,
            h('h3', { className: 'im-h' }, t('panel.title')),
            h('p', { className: 'im-sub' }, t('panel.subtitle'))),
          h('div', { className: 'im-master-col' },
            h('label', { className: 'im-switch' },
              h('input', {
                type: 'checkbox',
                checked: data.enabled === true,
                disabled: busy,
                onChange: () => send('set-options', { enabled: !data.enabled, baseRev: revOf() }),
              }),
              t('panel.masterSwitch')),
            // F7 临时静音：暂停期间提示词与「未安装插件」逐字节一致；到期由宿主定时器
            // 自动恢复，无需用户操作、不写盘。倒计时只是展示，权威在快照。
            muted && muteRemainingMs > 0
              ? h('div', { className: 'im-pause-bar' },
                h(MuteCountdown, {
                  until: disabledUntil,
                  format: (ms) => t('mute.active', { remaining: muteRemainingText(ms) }),
                  onExpired: () => setMuteExpired((n) => n + 1),
                }),
                h('button', { className: 'im-btn', disabled: busy, onClick: resumePause }, t('mute.resume')))
              : h('div', { className: 'im-pause-row' },
                h('button', {
                  className: 'im-btn',
                  disabled: busy,
                  onClick: () => setPauseMenuOpen(!pauseMenuOpen),
                }, t('mute.menu')),
                pauseMenuOpen
                  ? h('div', { className: 'im-pause-menu' },
                    h('button', { className: 'im-btn', disabled: busy, onClick: () => pauseFor(30 * 60000) }, t('mute.30m')),
                    h('button', { className: 'im-btn', disabled: busy, onClick: () => pauseFor(60 * 60000) }, t('mute.1h')),
                    h('button', { className: 'im-btn', disabled: busy, onClick: () => pauseFor(endOfToday() - Date.now()) }, t('mute.today')),
                    h('div', { className: 'im-meta' }, t('mute.hint')))
                  : null))),
        h('div', { className: 'im-status' },
          h('span', { className: dotClass }),
          h('span', { className: injection.error ? 'im-err' : 'im-meta' }, dotText)),
        h('div', { className: 'im-grid2' },
          h('div', null,
            h('label', { className: 'im-label', htmlFor: 'im-budget' }, t('budget.label')),
            h('input', {
              id: 'im-budget',
              className: 'im-input',
              type: 'number',
              min: limits.minBudget,
              max: limits.maxBudget,
              step: 100,
              value: budgetText,
              disabled: busy,
              title: t('budget.unitHint'),
              onFocus: () => { budgetFocusedRef.current = true },
              onChange: (ev) => setBudgetText(ev.target.value),
              onBlur: () => {
                // Editing is over: later pushes may sync the field again.
                budgetFocusedRef.current = false
                const parsed = Number(budgetText)
                if (!Number.isFinite(parsed) || parsed < limits.minBudget || parsed > limits.maxBudget) {
                  setBudgetText(String(data.budgetChars))
                  setError(t('budget.rangeError', { min: limits.minBudget, max: limits.maxBudget }))
                  return
                }
                send('set-options', { budgetChars: parsed, baseRev: revOf() })
              },
            }),
            h('div', { className: 'im-meta' },
              t('budget.note', { max: limits.maxBudget, tokens: Math.round(limits.maxBudget * 0.6) }))),
          h('div', null,
            h('label', { className: 'im-label' }, t('rules.label')),
            h('div', { className: 'im-meta' },
              t('rules.note')))),
        (data.enabled === true && activeCount > 0)
          ? h('div', { key: 'meter' },
            h('div', { className: 'im-meter' },
              h('div', {
                className: 'im-meter-fill' + (meter.omitted > 0 ? ' im-meter-fill-warn' : ''),
                style: { width: meter.percent + '%' },
              })),
            h('div', { className: 'im-meta im-meter-line' },
              t('budget.used', { used: meter.used, budget: meter.budget, tokens: meter.tokens })),
            meter.omitted > 0
              ? h('div', { className: 'im-warn im-meter-line' }, t('budget.omitted', { count: meter.omitted }))
              : null)
          : null,
        // ---- F13 配置集：列表 + 切换（唯一会改变注入内容的动作） ----
        setsList.length > 0
          ? h('div', { key: 'sets', className: 'im-sets' },
            h('div', { className: 'im-sets-row' },
              h('span', { className: 'im-section-title' }, t('sets.section')),
              h('span', { className: 'im-spacer' }),
              h('span', { className: 'im-meta' }, t('sets.total', { total: setTotalEntries, max: limits.maxEntries })),
              h('button', {
                className: 'im-btn',
                disabled: busy || setsList.length >= limits.maxSets,
                onClick: () => { setSetForm({ mode: 'create', id: '', name: '' }); setError('') },
              }, t('sets.create'))),
            h('div', { className: 'im-meta' }, t('sets.note')),
            setsList.map((set) => h('div', { className: 'im-sets-row', key: set.id },
              set.active === true
                ? h('span', { className: 'im-active-dot', title: t('sets.activeHint', { name: set.name }) })
                : h('span', { className: 'im-dot' }),
              h('span', { className: 'im-title' }, set.name),
              h('span', { className: 'im-meta' }, t('sets.itemMeta', { entries: set.entries, profiles: set.profiles })),
              set.active === true
                ? h('span', { className: 'im-tag im-tag-always' }, t('sets.activeBadge'))
                : null,
              h('span', { className: 'im-spacer' }),
              set.active === true
                ? null
                : h('button', {
                  className: 'im-btn im-btn-primary',
                  disabled: busy,
                  title: t('sets.switchHint'),
                  onClick: () => switchSet(set.id),
                }, t('sets.switch')),
              h('button', {
                className: 'im-btn',
                disabled: busy,
                onClick: () => { setSetForm({ mode: 'rename', id: set.id, name: set.name }); setError('') },
              }, t('sets.rename')),
              h('button', {
                className: 'im-btn',
                disabled: busy || setTotalEntries + set.entries > limits.maxEntries,
                onClick: () => { setSetForm({ mode: 'duplicate', id: set.id, name: set.name + t('sets.copySuffix') }); setError('') },
              }, t('sets.duplicate')),
              set.active === true
                ? null
                : h('button', {
                  className: 'im-btn im-btn-danger',
                  disabled: busy,
                  onClick: () => removeSet(set),
                }, t('sets.delete')))),
            setForm !== null
              ? h('div', { className: 'im-inline-form' },
                h('label', { className: 'im-meta', htmlFor: 'im-set-name' }, t('sets.nameLabel')),
                h('input', {
                  id: 'im-set-name',
                  className: 'im-input',
                  value: setForm.name,
                  maxLength: limits.maxSetName,
                  disabled: busy,
                  placeholder: t('sets.namePlaceholder'),
                  onChange: (ev) => setSetForm({ mode: setForm.mode, id: setForm.id, name: ev.target.value }),
                  onKeyDown: (ev) => { if (ev.key === 'Enter') submitSetForm() },
                }),
                h('button', { className: 'im-btn im-btn-primary', disabled: busy, onClick: submitSetForm }, t('sets.confirm')),
                h('button', { className: 'im-btn', disabled: busy, onClick: () => setSetForm(null) }, t('editor.cancel')))
              : null)
          : null,
        // ---- User persona ("用户形象"): facts about the USER, not a role ----
        h('div', { key: 'profiles', className: 'im-profiles' },
          h('div', { className: 'im-profiles-head' },
            h('span', { className: 'im-section-title' }, t('profiles.section')),
            h('button', {
              className: 'im-btn im-btn-primary',
              disabled: busy,
              onClick: () => { setProfileDraft(blankProfileDraft()); setDraft(null); setError('') },
            }, t('profiles.new')),
            h('span', { className: 'im-spacer' }),
            h('span', { className: 'im-meta' }, t('profiles.count', { total: profiles.length, active: activeProfiles }))),
          h('div', { className: 'im-meta im-profile-sub' }, t('profiles.subtitle')),
          profileDraft !== null
            ? h(ProfileEditor, {
              draft: profileDraft,
              busy: busy,
              limits: view !== null && view.limits ? view.limits : null,
              onChange: setProfileDraft,
              onSave: saveProfileDraft,
              onCancel: () => setProfileDraft(null),
            })
            : null,
          profiles.length === 0 && profileDraft === null
            ? h('div', { className: 'im-empty' }, t('profiles.empty'))
            : profiles.map((profile) => {
              // Only an ENABLED persona with content can be in the plan, so a
              // disabled card never wears a stale mark. A Host that publishes no
              // `injection.profiles` leaves both maps empty and no mark renders.
              const personaMark = profile.enabled !== true || profile.content === ''
                ? null
                : (truncatedProfileById.has(profile.id)
                  ? 'truncated'
                  : (renderedProfileById.has(profile.id) ? null : 'omitted'))
              return h('div', {
              className: 'im-profile-item' + (profile.enabled === true ? '' : ' im-profile-item-off'),
              key: profile.id,
            },
              h('div', { className: 'im-item-head' },
                h('span', { className: 'im-profile-name' },
                  profile.name !== '' ? profile.name : t('profiles.untitled')),
                personaMark === null
                  ? null
                  : h('span', {
                    className: 'im-tag ' + (personaMark === 'omitted' ? 'im-tag-off' : 'im-tag-cut'),
                    title: personaMark === 'omitted' ? t('profiles.omittedTitle') : t('profiles.truncatedTitle'),
                  }, personaMark === 'omitted' ? t('profiles.omitted') : t('profiles.truncated')),
                h('span', { className: 'im-spacer' }),
                h('label', { className: 'im-switch' },
                  h('input', {
                    type: 'checkbox',
                    checked: profile.enabled === true,
                    disabled: busy,
                    onChange: () => toggleProfile(profile),
                  }),
                  t('profiles.use')),
                h('button', {
                  className: 'im-btn',
                  disabled: busy,
                  onClick: () => editProfile(profile),
                }, t('entry.edit')),
                h('button', {
                  className: 'im-btn im-btn-danger',
                  disabled: busy,
                  onClick: () => removeProfile(profile),
                }, t('entry.delete'))),
              h(EntryBody, { text: profile.content, key: 'body' }),
              profile.updatedAt > 0
                ? h('div', { className: 'im-meta' }, t('entry.updatedAt', { time: new Date(profile.updatedAt).toLocaleString() }))
                : null)
            }),
          activeProfiles > 0
            ? h('div', { className: 'im-meta im-meter-line' }, t('profiles.chars', { count: profileChars }))
            : null),
        // F3 bulk action bar, only while in multi-select mode. "Select all"
        // covers the currently visible (filtered/searched) entries.
        (batchMode && entries.length > 0)
          ? h('div', { key: 'batchbar', className: 'im-batch-bar' },
            h('label', { className: 'im-switch' },
              h('input', {
                type: 'checkbox',
                className: 'im-batch-check',
                checked: visible.length > 0 && visible.every((entry) => selected.includes(entry.id)),
                disabled: busy,
                onChange: (ev) => {
                  const visibleIds = visible.map((entry) => entry.id)
                  if (ev.target.checked) {
                    setSelected([...new Set([...selected, ...visibleIds])])
                  } else {
                    setSelected(selected.filter((id) => !visibleIds.includes(id)))
                  }
                },
              }),
              t('batch.selectAll')),
            h('span', { className: 'im-meta' }, t('batch.selected', { count: liveSelected().length })),
            h('button', { className: 'im-btn', disabled: busy, onClick: () => doBatch('set-enabled', true) }, t('batch.enable')),
            h('button', { className: 'im-btn', disabled: busy, onClick: () => doBatch('set-enabled', false) }, t('batch.disable')),
            h('select', {
              className: 'im-select im-select-sm',
              defaultValue: '',
              disabled: busy,
              onChange: (ev) => {
                const v = Number(ev.target.value)
                if (v === 0 || v === 1 || v === 2) void doBatch('set-priority', v)
                ev.target.value = ''
              },
            },
              h('option', { value: '' }, t('batch.priority')),
              h('option', { value: '2' }, t('priority.high')),
              h('option', { value: '1' }, t('priority.normal')),
              h('option', { value: '0' }, t('priority.low'))),
            h('button', { className: 'im-btn', disabled: busy, onClick: batchAddTags }, t('batch.addTags')),
            h('span', { className: 'im-spacer' }),
            h('button', {
              className: 'im-btn im-btn-danger',
              disabled: busy,
              onClick: () => {
                const ids = liveSelected()
                if (ids.length === 0) {
                  setError(t('batch.noneSelected'))
                  return
                }
                confirmThen(t('batch.confirmDelete', { count: ids.length }),
                  () => { void doBatch('delete', undefined, ids) })
              },
            }, t('batch.delete')),
            h('button', { className: 'im-btn', disabled: busy, onClick: exitBatch }, t('batch.exit')))
          : null,
        // Browser runtimes get window.prompt for the bulk tag text; Electron's
        // prompt throws instead, so the same action falls back to this field.
        (batchMode && batchTagOpen)
          ? h('div', { key: 'batchtags', className: 'im-batch-tags' },
            h('input', {
              className: 'im-input',
              type: 'text',
              autoFocus: true,
              value: batchTagText,
              disabled: busy,
              placeholder: t('batch.tagInputPlaceholder'),
              onChange: (ev) => setBatchTagText(ev.target.value),
              onKeyDown: (ev) => {
                if (ev.key === 'Enter') {
                  ev.preventDefault()
                  if (commitBatchTags(batchTagText)) closeBatchTags()
                } else if (ev.key === 'Escape') {
                  ev.preventDefault()
                  closeBatchTags()
                }
              },
            }),
            h('button', {
              className: 'im-btn im-btn-primary',
              disabled: busy,
              onClick: () => { if (commitBatchTags(batchTagText)) closeBatchTags() },
            }, t('batch.tagConfirm')),
            h('button', {
              className: 'im-btn',
              disabled: busy,
              onClick: () => { closeBatchTags() },
            }, t('batch.tagCancel')))
          : null,
        // ---- F17 本地预演：字面关键词匹配「按需」条目（不是模型真实判断） ----
        (data.enabled === true && autoEntries.length > 0)
          ? h('div', { key: 'sim', className: 'im-profiles' },
            h('div', { className: 'im-profiles-head' },
              h('span', { className: 'im-section-title' }, t('sim.title')),
              h('span', { className: 'im-spacer' }),
              h('button', {
                className: 'im-btn',
                disabled: busy,
                onClick: () => setSimOpen(!simOpen),
              }, simOpen ? t('sim.hide') : t('sim.toggle'))),
            simOpen
              ? h('div', null,
                // The disclaimer is deliberately NOT small print in grey: it is
                // a warning that this is a heuristic, so it reads as one.
                h('div', { className: 'im-warn im-profile-sub' }, t('sim.disclaimer')),
                h('input', {
                  className: 'im-input',
                  value: simQuery,
                  disabled: busy,
                  placeholder: t('sim.placeholder'),
                  onChange: (ev) => setSimQuery(ev.target.value),
                }),
                h('div', { className: 'im-meta im-meter-line' }, t('sim.onlyAuto')),
                simQuery.trim() === ''
                  ? h('div', { className: 'im-meta im-meter-line' }, t('sim.hint'))
                  : h('div', { className: 'im-sim-result' },
                    h('div', { className: 'im-meta' }, t('sim.summary', { total: sim.autoTotal, hit: sim.results.length })),
                    sim.results.length === 0
                      ? h('div', { className: 'im-meta' }, t('sim.none'))
                      : sim.results.slice(0, 8).map((hit) => {
                        const entry = data.entries.find((candidate) => candidate.id === hit.id)
                        if (entry === undefined) return null
                        return h('div', { className: 'im-sim-item', key: hit.id },
                          h('span', { className: 'im-title' }, entry.title !== '' ? entry.title : t('entry.untitled')),
                          h('span', { className: 'im-tag im-tag-sim-' + hit.level },
                            hit.level === 'high' ? t('sim.levelHigh') : (hit.level === 'mid' ? t('sim.levelMid') : t('sim.levelLow'))),
                          h('span', { className: 'im-meta' }, t('sim.matched', { terms: hit.terms.join(' / ') })),
                          hit.whenEmpty ? h('span', { className: 'im-warn' }, t('sim.noWhen')) : null,
                          omittedById.has(hit.id) ? h('span', { className: 'im-tag im-tag-off' }, t('sim.omitted')) : null)
                      })))
              : null)
          : null,
        // F2 filters: tag chips (only when tags exist) plus mode/status/sort.
        entries.length > 0
          ? h('div', { key: 'filters', className: 'im-filter-row' },
            allTags.length > 0
              ? h('div', { className: 'im-filter-chips' },
                h('button', {
                  type: 'button',
                  className: 'im-filter-chip' + (tagFilter === '' ? ' im-filter-chip-on' : ''),
                  onClick: () => setTagFilter(''),
                }, t('filter.all')),
                allTags.map((tag) => h('button', {
                  type: 'button',
                  key: tag,
                  className: 'im-filter-chip' + (tagFilter === tag ? ' im-filter-chip-on' : ''),
                  title: t('filter.tag'),
                  onClick: () => setTagFilter(tagFilter === tag ? '' : tag),
                }, tag)))
              : null,
            h('div', { className: 'im-filter-selects' },
              h('label', { className: 'im-fselect' }, t('filter.mode'),
                h('select', {
                  className: 'im-select im-select-sm',
                  value: modeFilter,
                  onChange: (ev) => setModeFilter(ev.target.value),
                },
                  h('option', { value: '' }, t('filter.all')),
                  h('option', { value: 'always' }, t('filter.modeAlways')),
                  h('option', { value: 'auto' }, t('filter.modeAuto')))),
              h('label', { className: 'im-fselect' }, t('filter.status'),
                h('select', {
                  className: 'im-select im-select-sm',
                  value: statusFilter,
                  onChange: (ev) => setStatusFilter(ev.target.value),
                },
                  h('option', { value: '' }, t('filter.all')),
                  h('option', { value: 'enabled' }, t('filter.statusEnabled')),
                  h('option', { value: 'disabled' }, t('filter.statusDisabled')))),
              h('label', { className: 'im-fselect' }, t('sort.label'),
                h('select', {
                  className: 'im-select im-select-sm',
                  value: sortKey,
                  onChange: (ev) => setSortKey(ev.target.value),
                },
                  h('option', { value: 'priority' }, t('sort.priority')),
                  h('option', { value: 'updated' }, t('sort.updated')),
                  h('option', { value: 'title' }, t('sort.title'))))))
          : null,
        entries.length > 0 ? h('div', { key: 'search' },
          h('input', {
            className: 'im-input',
            value: query,
            placeholder: t('search.placeholder', { count: entries.length }),
            onChange: (ev) => setQuery(ev.target.value),
          }),
          (query.trim() !== '' || filtersActive)
            ? h('div', { className: 'im-meta im-search-meta' }, t('search.matchCount', { shown: visible.length, total: entries.length }))
            : null) : null,
        h('div', { className: 'im-row-wrap' },
          h('button', {
            className: 'im-btn im-btn-primary',
            disabled: busy,
            onClick: () => { setDraft(blankDraft()); setProfileDraft(null); setError('') },
          }, t('action.new')),
          h('button', { className: 'im-btn', disabled: busy, onClick: () => send('reload', null) }, t('action.reload')),
          h('button', { className: 'im-btn', disabled: busy, onClick: doExport }, t('action.export')),
          h('button', {
            className: 'im-btn',
            disabled: busy,
            onClick: () => {
              const el = importInputRef.current
              if (el !== null && el !== undefined) el.click()
            },
          }, t('action.import')),
          h('button', {
            className: 'im-btn',
            disabled: busy,
            title: t('restore.hint'),
            onClick: () => {
              const el = restoreInputRef.current
              if (el !== null && el !== undefined) el.click()
            },
          }, t('action.restore')),
          h('button', {
            className: 'im-btn',
            disabled: busy || draft !== null || profileDraft !== null,
            onClick: () => { void openSource() },
          }, t('source.mode')),
          h('button', {
            className: 'im-btn',
            disabled: busy,
            onClick: () => setShowPreview(!showPreview),
          }, showPreview ? t('action.hidePreview') : t('action.showPreview')),
          h('button', {
            className: 'im-btn',
            disabled: busy || entries.length === 0,
            onClick: () => { setBatchMode(!batchMode); setSelected([]); closeBatchTags() },
          }, batchMode ? t('batch.exit') : t('action.batch')),
          h('span', { className: 'im-spacer' }),
          h('span', { className: 'im-meta' }, t('stats.count', { total: entries.length, active: activeCount }))),
        exportFallback !== null
          ? h('div', { className: 'im-diag-fallback' },
            h('div', { className: 'im-meta' }, t('export.fallbackHint')),
            h('textarea', {
              className: 'im-textarea',
              readOnly: true,
              value: exportFallback,
              onFocus: (ev) => { if (typeof ev.target.select === 'function') ev.target.select() },
            }),
            h('div', { className: 'im-row-wrap' },
              h('button', { className: 'im-btn', onClick: () => clearExportFallback() }, t('export.fallbackClose'))))
          : null,
        isAndroidWebView()
          ? h('div', { className: 'im-meta' }, t('import.webviewHint'))
          : null,
        h('div', { className: 'im-divider' }),
        h('div', { className: 'im-meta' },
          storage.path ? t('storage.file', { path: storage.path }) : t('storage.noFile')),
        h('div', { className: 'im-meta' },
          storage.savedAt ? t('storage.savedAt', { time: new Date(storage.savedAt).toLocaleString() }) : t('storage.notSaved')),
        storage.migratedFrom
          ? h('div', { className: 'im-ok' }, t('storage.migrated', { path: storage.migratedFrom }))
          : null,
        storage.warning ? h('div', { className: 'im-warn' }, storage.warning) : null,
        // A4: an explicit decision, never an automatic import.
        storage.legacyPending
          ? h('div', { className: 'im-warn' },
            h('div', null, t('storage.legacyPending', {
              path: storage.legacyPending.path,
              entries: storage.legacyPending.entries,
              profiles: storage.legacyPending.profiles,
            })),
            h('div', { className: 'im-row-wrap' },
              h('button', {
                className: 'im-btn im-btn-primary',
                disabled: busy,
                onClick: adoptLegacy,
              }, t('storage.legacyAdopt')),
              h('button', { className: 'im-btn', disabled: busy, onClick: dismissLegacy },
                t('storage.legacyDismiss'))))
          : null,
        // ---- F18 备份位置 ----
        h('div', { key: 'backup', className: 'im-backup' },
          h('div', { className: 'im-section-title' }, t('backup.section')),
          h('label', { className: 'im-label', htmlFor: 'im-backup-dir' }, t('backup.label')),
          h('div', { className: 'im-backup-row' },
            h('input', {
              id: 'im-backup-dir',
              className: 'im-input',
              value: backupText,
              disabled: busy,
              maxLength: limits.maxBackupDir,
              placeholder: t('backup.placeholder'),
              onFocus: () => { backupFocusedRef.current = true },
              onChange: (ev) => setBackupText(ev.target.value),
              onBlur: () => { backupFocusedRef.current = false },
            }),
            h('button', { className: 'im-btn im-btn-primary', disabled: busy, onClick: applyBackupDir }, t('backup.apply')),
            h('button', { className: 'im-btn', disabled: busy, onClick: exportToDir }, t('backup.exportToDir'))),
          h('div', { className: 'im-meta' }, t('backup.hint')),
          h('div', { className: 'im-meta' }, t('backup.multiDevice'))),
        // ---- F14 版本历史 ----
        h('div', { key: 'history', className: 'im-history' },
          h('div', { className: 'im-profiles-head' },
            h('span', { className: 'im-section-title' }, t('history.section')),
            h('span', { className: 'im-spacer' }),
            history !== null ? h('span', { className: 'im-meta' }, t('history.count', { count: history.items.length })) : null,
            h('button', { className: 'im-btn', disabled: busy, onClick: toggleHistory }, historyOpen ? t('history.hide') : t('history.show'))),
          h('div', { className: 'im-meta im-profile-sub' }, t('history.subtitle', { max: limits.maxHistory })),
          historyOpen
            ? (historyBusy && history === null
              ? h('div', { className: 'im-meta' }, t('history.loading'))
              : (history === null || history.items.length === 0
                ? h('div', { className: 'im-meta' }, t('history.empty'))
                : h('div', { className: 'im-list-scroll' }, history.items.map((item) => {
                  const when = new Date(item.epoch).toLocaleString()
                  const size = Math.max(1, Math.round(item.bytes / 1024))
                  return h('div', {
                    className: 'im-history-item' + (item.rev === data.rev ? ' im-history-item-current' : ''),
                    key: item.name,
                  },
                    h('span', { className: 'im-title' }, when),
                    h('span', { className: 'im-tag' }, 'rev ' + item.rev),
                    h('span', { className: 'im-history-sub' },
                      item.entries === null
                        ? t('history.itemMetaLite', { size })
                        : t('history.itemMeta', {
                          entries: item.entries,
                          profiles: item.profiles === null ? 0 : item.profiles,
                          size,
                        })),
                    item.foreign === true ? h('span', { className: 'im-tag im-tag-off' }, t('history.foreign', { device: item.device })) : null,
                    h('span', { className: 'im-spacer' }),
                    h('button', { className: 'im-btn', disabled: busy, onClick: () => rollbackTo(item) }, t('history.restore')),
                    h('button', { className: 'im-btn im-btn-danger', disabled: busy, onClick: () => removeSnapshot(item) }, t('history.delete')))
                }))))
            : null,
          history !== null && history.dir !== ''
            ? h('div', { className: 'im-meta' }, t('history.dir', { dir: history.dir }))
            : null),
        // ---- F12 诊断与安全状态（默认收起；纯展示，无写路由） ----
        h('div', { key: 'diag', className: 'im-diag' },
          h('div', { className: 'im-profiles-head' },
            h('span', { className: 'im-section-title' }, t('diag.section')),
            h('span', { className: 'im-spacer' }),
            h('button', { className: 'im-btn', disabled: busy, onClick: () => setDiagOpen(!diagOpen) },
              diagOpen ? t('diag.hide') : t('diag.show')),
            h('button', { className: 'im-btn', disabled: busy, onClick: copyDiagnostics }, t('diag.copy'))),
          diagOpen
            ? h('div', null,
              h('div', { className: 'im-diag-group' },
                h('span', { className: 'im-section-title im-diag-sub' }, t('diag.groupStorage')),
                diagRow(t('diag.storagePath'), diagValue(storage.path)),
                diagRow(t('diag.onDisk'), diagYesNo(storage.onDisk === true)),
                diagRow(t('diag.loadedFrom'), diagValue(diagLoadedFrom)),
                diagRow(t('diag.savedAt'), typeof storage.savedAt === 'number' && storage.savedAt > 0
                  ? new Date(storage.savedAt).toLocaleString()
                  : t('diag.none')),
                diagRow(t('diag.rev'), String(diagRev))),
              h('div', { className: 'im-diag-group' },
                h('span', { className: 'im-section-title im-diag-sub' }, t('diag.groupInjection')),
                diagRow(t('diag.registered'), diagYesNo(injection.registered === true)),
                diagRow(t('diag.pulls'), String(typeof injection.pulls === 'number' ? injection.pulls : 0)),
                diagRow(t('diag.chars'),
                  String(typeof injection.chars === 'number' ? injection.chars : 0) + ' / '
                  + String(typeof injection.budget === 'number' ? injection.budget : data.budgetChars))),
              h('div', { className: 'im-diag-group' },
                h('span', { className: 'im-section-title im-diag-sub' }, t('diag.groupBackup')),
                diagRow(t('diag.backupDir'), typeof storage.backupDir === 'string' && storage.backupDir !== ''
                  ? storage.backupDir
                  : t('diag.backupDefault')),
                diagRow(t('diag.backupPath'), diagValue(storage.backupPath)),
                diagRow(t('diag.historyDir'), diagValue(storage.historyDir)),
                diagRow(t('diag.historyCount'), String(typeof storage.historyCount === 'number' ? storage.historyCount : 0)),
                diagRow(t('diag.schemaFile'), diagValue(storage.schemaFile))),
              h('div', { className: 'im-diag-group' },
                h('span', { className: 'im-section-title im-diag-sub' }, t('diag.groupIssues')),
                diagRow(t('diag.issueStorage'), diagValue(storage.error)),
                diagRow(t('diag.issueWarning'), diagValue(storage.warning)),
                diagRow(t('diag.issueHistory'), diagValue(storage.historyError)),
                diagRow(t('diag.issueSection'), diagValue(injection.error))),
              diagFallback !== null
                ? h('div', { className: 'im-diag-fallback' },
                  h('div', { className: 'im-meta' }, t('diag.copyManual')),
                  h('textarea', {
                    className: 'im-textarea',
                    readOnly: true,
                    value: diagFallback,
                    onFocus: (ev) => { if (typeof ev.target.select === 'function') ev.target.select() },
                  }))
                : null)
            : null),
        liveDown ? h('div', { className: 'im-meta', role: 'status' }, t('sse.down')) : null,
        error !== '' ? h('div', { className: 'im-err', role: 'alert' }, error) : null,
        // 1.6.4: the in-panel confirmation. Rendered where the banners are, so a
        // parked destructive action is impossible to miss and the list it
        // refers to sits right below it.
        pendingConfirm !== null
          ? h('div', { className: 'im-confirm', role: 'group', key: 'pending-confirm' },
            h('div', { className: 'im-confirm-text' }, pendingConfirm.message),
            h('div', { className: 'im-row' },
              h('button', {
                className: 'im-btn im-btn-primary',
                // R2 (1.6.5): one activation, one action. A double tap (or a
                // touch jitter) used to run the replayed handler twice; the
                // delete survived on the host's idempotency, but import/restore
                // were never verified. `busy` also blocks it here, so an action
                // that is already in flight cannot be re-fired from the bar.
                disabled: busy === true
                  || (pendingConfirm !== null && confirmFiringRef.current === pendingConfirm.id),
                onClick: () => {
                  const pending = pendingConfirm
                  if (pending === null || confirmFiringRef.current === pending.id) return
                  // Stays set to THIS question's id: a second activation of the
                  // same bar (double tap, touch jitter) must not run the action
                  // twice, while the NEXT question — a different id — is still
                  // confirmable. The delete survived on the host's idempotency;
                  // import/restore never had that guarantee.
                  confirmFiringRef.current = pending.id
                  // 1.6.7 (A4): pop the HEAD. Any other parked question keeps
                  // its place and is shown next, instead of having been
                  // silently overwritten by this one.
                  setPendingConfirms((queue) => queue.slice(1))
                  void pending.action()
                },
              }, t('confirm.yes')),
              h('button', {
                className: 'im-btn',
                onClick: () => setPendingConfirms((queue) => queue.slice(1)),
              }, t('confirm.no'))))
          : null,
        error === '' && notice !== '' ? h('div', { className: 'im-ok', role: 'status', 'aria-live': 'polite' }, notice) : null,
        error === '' && notice === '' && storage.error ? h('div', { className: 'im-err', role: 'alert' }, storage.error) : null,
        undo !== null ? h('div', { className: 'im-undo', key: 'undo' },
          h('span', null, t('undo.deleted', { title: undo.entry.title !== '' ? undo.entry.title : t('entry.untitled') })),
          h('button', { disabled: busy, onClick: () => {
            const entry = cloneEntry(undo.entry)
            send('save-entry', { entry, baseRev: revOf() }).then((result) => {
              if (result === null || result.ok !== true) {
                // A failed restore must not eat the offer: re-arm the bar so
                // the user can retry. absorb() has already pulled in the
                // winning snapshot, so the next click sends its fresh rev.
                setUndo({ entry, expires: Date.now() + UNDO_TTL_MS })
                return
              }
              setUndo(null)
              setNotice(t('undo.restored'))
            })
          } }, t('undo.restore')),
          h('button', { className: 'im-btn', disabled: busy, onClick: () => setUndo(null) }, t('undo.dismiss'))) : null,
        showPreview ? h('div', null,
          h('label', { className: 'im-label' }, t('preview.label')),
          h('pre', { className: 'im-pre' }, view.preview === '' ? t('preview.empty') : view.preview)) : null,
        h('input', {
          key: 'import-input',
          type: 'file',
          accept: '.json,application/json',
          style: { display: 'none' },
          ref: importInputRef,
          onChange: (ev) => {
            const file = ev.target.files && ev.target.files.length > 0 ? ev.target.files[0] : null
            ev.target.value = ''
            if (file !== null) void handleImportFile(file)
          },
        }),
        // F14: the whole-store restore picker. A separate input because its
        // confirmation and its semantics (replace, not merge) differ from import.
        h('input', {
          key: 'restore-input',
          type: 'file',
          accept: '.json,application/json',
          style: { display: 'none' },
          ref: restoreInputRef,
          onChange: (ev) => {
            const file = ev.target.files && ev.target.files.length > 0 ? ev.target.files[0] : null
            ev.target.value = ''
            if (file !== null) void handleRestoreFile(file)
          },
        }))

      /**
       * F16 源码模式 replaces the list area entirely: editing the raw JSON and
       * editing the cards are two views of ONE store, so they are never shown
       * at once (and the entry/persona editors must be closed first — see
       * openSource). The header card stays visible so the master switch, the
       * budget and the set switcher remain reachable.
       */
      if (sourceMode) {
        const canSave = sourceVerdict === null || sourceVerdict.ok === true || sourceVerdict.paused === true
        return h('div', { className: 'im-root' },
          header,
          h('div', { className: 'im-card' },
            h('div', { className: 'im-profiles-head' },
              h('span', { className: 'im-section-title' }, t('source.section')),
              h('span', { className: 'im-spacer' }),
              sourceBaseRev !== undefined
                ? h('span', { className: 'im-meta' }, 'rev ' + sourceBaseRev)
                : null),
            h('div', { className: 'im-meta' }, t('source.subtitle')),
            h('div', { className: 'im-source' },
              h('textarea', {
                className: 'im-textarea im-textarea-source',
                value: sourceText,
                disabled: busy,
                spellCheck: false,
                onChange: (ev) => setSourceText(ev.target.value),
              }),
              sourceVerdict !== null
                ? h('div', { className: sourceVerdict.ok ? 'im-source-ok' : 'im-warn' }, sourceVerdict.message)
                : null,
              error !== '' ? h('div', { className: 'im-err', role: 'alert' }, error) : null,
              // Saving can be refused (a conflict, a future version, a shape
              // problem). The draft is never thrown away by a refusal, and the
              // user needs to know that before deciding what to do next.
              error !== '' ? h('div', { className: 'im-meta' }, t('source.keepDraft')) : null,
              error === '' && notice !== '' ? h('div', { className: 'im-ok', role: 'status', 'aria-live': 'polite' }, notice) : null,
              h('div', { className: 'im-row-wrap' },
                h('button', {
                  className: 'im-btn im-btn-primary',
                  disabled: busy || !canSave,
                  onClick: saveSource,
                }, busy ? t('editor.saving') : t('source.save')),
                h('button', { className: 'im-btn', disabled: busy, onClick: reloadSource }, t('source.reload')),
                h('span', { className: 'im-spacer' }),
                h('button', {
                  className: 'im-btn',
                  disabled: busy,
                  onClick: () => { setSourceMode(false); setSourceVerdict(null); setError(''); setNotice('') },
                }, t('source.exit'))))))
      }

      const items = visible.map((entry) => {
        const tags = [
          h('span', {
            className: 'im-tag ' + (entry.mode === 'always' ? 'im-tag-always' : 'im-tag-auto'),
            key: 'mode',
          }, entry.mode === 'always' ? t('tag.always') : t('tag.auto')),
        ]
        if (entry.priority === 2) tags.push(h('span', { className: 'im-tag im-tag-high', key: 'p' }, t('priority.high')))
        else if (entry.priority === 0) tags.push(h('span', { className: 'im-tag', key: 'p' }, t('priority.low')))
        // Budget marks from the Host's injection plan. Only active entries can
        // appear in the plans, so a disabled entry never gets a stale mark.
        if (omittedById.has(entry.id)) {
          tags.push(h('span', {
            className: 'im-tag im-tag-off', key: 'off', title: t('tag.omittedTitle'),
          }, t('tag.omitted')))
        } else if (truncatedById.has(entry.id)) {
          tags.push(h('span', {
            className: 'im-tag im-tag-cut', key: 'cut', title: t('tag.truncatedTitle'),
          }, t('tag.truncated')))
        }
        // F17: the local preview's literal overlap, shown only while the
        // preview is open so the mark always comes with its disclaimer.
        const simHit = simOpen ? simById.get(entry.id) : undefined
        if (simHit !== undefined) {
          tags.push(h('span', {
            className: 'im-tag im-tag-sim-' + simHit.level,
            key: 'sim',
            title: t('sim.matched', { terms: simHit.terms.join(' / ') }),
          }, simHit.level === 'high' ? t('sim.levelHigh') : (simHit.level === 'mid' ? t('sim.levelMid') : t('sim.levelLow'))))
        }
        return h('div', {
          className: 'im-item' + (entry.enabled ? '' : ' im-item-off'),
          key: entry.id,
        },
          h('div', { className: 'im-item-head' },
            batchMode
              ? h('input', {
                type: 'checkbox',
                className: 'im-batch-check',
                checked: selected.includes(entry.id),
                disabled: busy,
                onChange: () => toggleSelected(entry.id),
              })
              : null,
            h('span', { className: 'im-title' }, entry.title),
            tags,
            h('span', { className: 'im-spacer' }),
            batchMode
              ? null
              : h('label', { className: 'im-switch' },
                h('input', {
                  type: 'checkbox',
                  checked: entry.enabled === true,
                  disabled: busy,
                  onChange: () => {
                    const next = cloneEntry(entry)
                    next.enabled = !entry.enabled
                    send('save-entry', { entry: next, baseRev: revOf() })
                  },
                }),
                t('entry.enabled')),
            batchMode
              ? null
              : h('button', {
                className: 'im-btn',
                disabled: busy,
                onClick: () => {
                  // A6 (1.6.5): the editor is an early return, so a confirmation
                  // parked in the list view would be invisible while the draft
                  // is open — the action would hang until the editor closed.
                  // 1.6.7 (A4): that applies to the whole QUEUE now, and it is
                  // still an intentional drop — the operator opened an editor,
                  // so they are no longer answering those questions.
                  setPendingConfirms([])
                  setDraft(cloneEntry(entry))
                  setProfileDraft(null)
                  setError('')
                },
              }, t('entry.edit')),
            batchMode
              ? null
              : h('button', {
                className: 'im-btn im-btn-danger',
                disabled: busy,
                // A bare "删除" is ambiguous for a screen reader (and for any
                // test) when the page also has set delete, snapshot delete and
                // batch delete. Name the target.
                'aria-label': t('entry.deleteAria', {
                  title: entry.title !== '' ? entry.title : t('entry.untitled'),
                }),
                title: t('entry.deleteAria', {
                  title: entry.title !== '' ? entry.title : t('entry.untitled'),
                }),
                onClick: () => {
                  // R1 (1.6.5): the action lives AFTER the guard, never only
                  // inside the replay closure. `confirmThen` returns false on
                  // "a real dialog said yes" and does NOT run `run` itself, so
                  // the 1.6.4 shape (action only in the closure, nothing after
                  // the `if`) made this button a silent no-op on desktop and in
                  // the browser. The lint gate now rejects that shape.
                  const removeEntry = () => {
                    // Keep the full entry for the undo bar; the POST response
                    // (not this closure) is what confirms the deletion happened.
                    setUndo(null)
                    send('delete-entry', { id: entry.id, baseRev: revOf() }).then((result) => {
                      if (result === null || result.ok !== true) return
                      setUndo({ entry, expires: Date.now() + UNDO_TTL_MS })
                    })
                  }
                  // 1.6.5 contract: confirmThen runs this action itself (or parks
                  // it), so there is exactly one execution site.
                  confirmThen(t('entry.confirmDelete', {
                    title: entry.title !== '' ? entry.title : t('entry.untitled'),
                  }), removeEntry)
                },
              }, t('entry.delete'))),
          h(EntryBody, { text: entry.content, key: 'body' }),
          Array.isArray(entry.tags) && entry.tags.length > 0
            ? h('div', { className: 'im-entry-tags' },
              entry.tags.map((tag) => h('span', { className: 'im-chip', key: tag }, tag)))
            : null,
          entry.mode === 'auto' && entry.when !== ''
            ? h('div', { className: 'im-meta' }, t('entry.when', { when: entry.when }))
            : null,
          // The Host stamps updatedAt on every save; entries imported from an
          // old export (or predating the field) carry 0/undefined and show
          // nothing rather than a 1970-01-01.
          entry.updatedAt > 0
            ? h('div', { className: 'im-meta' }, t('entry.updatedAt', { time: new Date(entry.updatedAt).toLocaleString() }))
            : null)
      })

      const list = entries.length === 0
        ? h('div', { className: 'im-empty', key: 'empty' },
          t('list.empty'))
        : visible.length === 0
          ? h('div', { className: 'im-empty', key: 'no-match' },
            keyword === ''
              ? t('list.filteredEmpty')
              : t('list.noMatch', { query: query.trim() }))
          : h('div', { className: 'im-list', key: 'list' }, items)

      return h('div', { className: 'im-root' }, header, list)
    }

    const SLOT_RETRY_LIMIT = 20
    const SLOT_RETRY_DELAY_MS = 50

    /**
     * Resolve the slot service, mounting the panel as soon as it exists.
     *
     * `slots` is a declared injection (see exports.inject below), so a host that
     * honours declarations holds this plugin until the service is published. A
     * host that resolves injections lazily — or publishes the service late —
     * used to leave the panel silently missing: one console.error, no retry,
     * and a settings page the user never sees while the plugin still looks
     * installed. Retrying for ~1s covers that window; after the last attempt the
     * failure is loud and names what is missing.
     */
    function apply(ctx) {
      // Kept for lazy service lookups: the official locale service may be
      // published before or after this plugin activates.
      runtimeCtx = ctx

      const resolveSlots = () => {
        // ctx.get() can throw on a disposed context, and this call sits outside
        // safeMount's try — an escaping throw here killed the retry timer with
        // no message anywhere.
        try {
          return ctx.slots !== undefined ? ctx.slots : ctx.get('slots')
        } catch (err) {
          console.error('[instruction-memory] 读取 slots 服务失败：'
            + (err !== null && err !== undefined && typeof err.message === 'string' ? err.message : String(err)))
          return undefined
        }
      }

      // A retry can fire after the fiber was disposed (plugin disabled, host
      // shutting down); registering into a dead context throws, and an uncaught
      // throw inside a timer is invisible to the loader that would normally
      // report it. Treat it as "nothing to mount" instead.
      const safeMount = (target) => {
        try {
          mountPanel(ctx, target)
          return true
        } catch (err) {
          // F19: this used to swallow the throw outright — the panel simply
          // never appeared and nothing anywhere said so.
          const detail = '注册设置页时抛出异常：' + (err !== null && err !== undefined && typeof err.message === 'string' ? err.message : String(err))
          console.error('[instruction-memory] ' + detail)
          showMountFailureNotice(detail)
          return false
        }
      }

      const immediate = resolveSlots()
      if (immediate !== undefined) {
        safeMount(immediate)
        return
      }

      let attempt = 0
      const retry = () => {
        attempt += 1
        const late = resolveSlots()
        if (late !== undefined) {
          safeMount(late)
          return
        }
        if (attempt >= SLOT_RETRY_LIMIT) {
          const detail = '宿主没有发布 slots 服务（重试 '
            + SLOT_RETRY_LIMIT + ' 次，约 ' + (SLOT_RETRY_LIMIT * SLOT_RETRY_DELAY_MS) + 'ms）'
          console.error('[instruction-memory] ' + detail + '；settings page not registered')
          showMountFailureNotice(detail)
          return
        }
        schedule(retry)
      }
      schedule(retry)
    }

    /**
     * R8: read the running plugin version for the mount-failure notice.
     *
     * The settings route does not depend on `slots`, so `state` normally
     * answers even when the panel could not mount — which is exactly the
     * moment someone copies a version number into a bug report. Best effort in
     * every direction: no `fetch`, no route, a refusal by the host's auth
     * gate, a timeout or a malformed body all resolve to null, and the notice
     * simply omits the line.
     */
    function probePluginVersion() {
      try {
        if (typeof fetch !== 'function') return Promise.resolve(null)
        const controller = typeof AbortController === 'function' ? new AbortController() : null
        const options = {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ method: 'state', args: null }),
        }
        if (controller !== null) {
          options.signal = controller.signal
          const timer = setTimeout(() => controller.abort(), 2000)
          if (timer !== null && typeof timer === 'object' && typeof timer.unref === 'function') timer.unref()
        }
        return fetch(apiEndpoint(), options)
          .then((response) => (response.ok === true ? response.json() : null))
          .then((payload) => (payload !== null && payload !== undefined
            && payload.ok === true
            && payload.snapshot !== null && typeof payload.snapshot === 'object'
            && typeof payload.snapshot.pluginVersion === 'string'
            && payload.snapshot.pluginVersion !== ''
            ? payload.snapshot.pluginVersion
            : null))
          .catch(() => null)
      } catch {
        return Promise.resolve(null)
      }
    }

    /**
     * F19: make a failed mount VISIBLE instead of console-only.
     *
     * The panel is how the user sees and edits their memory. When `slots` never
     * resolves, the previous code wrote one console.error: the plugin looked
     * installed, the settings page had no section, and nothing told the user
     * why. A console line is not a user interface.
     *
     * The notice is deliberately dependency-free — plain DOM, inline styles,
     * `textContent` only (never innerHTML) — because the very thing that failed
     * is the service that would supply a styled component. It is non-modal and
     * self-removing so it cannot become a permanent artefact of a transient
     * race (a late `slots` publish still mounts the panel; the banner then
     * only says the panel appeared late).
     */
    function showMountFailureNotice(detail) {
      try {
        if (typeof document === 'undefined' || document.body === null) return
        const id = 'dsh-instruction-memory-mount-failure'
        const existing = document.getElementById(id)
        if (existing !== null) existing.remove()

        const box = document.createElement('div')
        box.id = id
        box.setAttribute('role', 'status')
        box.style.cssText = [
          'position:fixed', 'right:16px', 'bottom:calc(16px + env(safe-area-inset-bottom,0px))', 'z-index:2147483000',
          'max-width:min(380px,calc(100vw - 32px))',
          'background:#3a1d1d', 'color:#ffe8e8', 'border:1px solid #7a3a3a',
          'border-radius:10px', 'padding:12px 14px',
          'font:13px/1.5 system-ui,-apple-system,Segoe UI,sans-serif',
          'box-shadow:0 8px 24px rgba(0,0,0,.45)',
        ].join(';')

        const title = document.createElement('div')
        title.style.cssText = 'font-weight:600;margin-bottom:4px'
        title.textContent = '指令记忆：设置页挂载失败'
        box.appendChild(title)

        const body = document.createElement('div')
        body.textContent = detail
        box.appendChild(body)

        const hint = document.createElement('div')
        hint.style.cssText = 'margin-top:6px;opacity:.75'
        hint.textContent = '记忆注入本身仍在工作；请检查宿主版本与插件日志，或重装插件后刷新页面。'
        box.appendChild(hint)

        const close = document.createElement('button')
        close.type = 'button'
        close.textContent = '关闭'
        close.style.cssText = 'margin-top:8px;background:transparent;color:#ffe8e8;border:1px solid #7a3a3a;border-radius:6px;padding:2px 10px;cursor:pointer;font:inherit'
        close.addEventListener('click', () => box.remove())
        box.appendChild(close)

        document.body.appendChild(box)
        // R8: name the running version. Appended after the banner exists so a
        // slow or refused probe can never delay the warning itself.
        probePluginVersion().then((version) => {
          if (version === null) return
          const meta = document.createElement('div')
          meta.style.cssText = 'margin-top:6px;opacity:.75'
          meta.textContent = '插件版本 ' + version
          box.appendChild(meta)
        }).catch(() => {})
        // Non-modal and self-removing: a failure that persists past 30 s has
        // already been reported once; leaving a banner on screen forever is
        // worse than a dismissible one the user can re-trigger by reloading.
        const timer = setTimeout(() => box.remove(), 30000)
        if (timer !== null && typeof timer === 'object' && typeof timer.unref === 'function') timer.unref()
      } catch {
        // A banner is a courtesy: never let it be the reason the plugin throws.
      }
    }

    function schedule(fn) {
      const timer = setTimeout(fn, SLOT_RETRY_DELAY_MS)
      // Never hold a process open just to finish retrying.
      if (timer !== null && typeof timer === 'object' && typeof timer.unref === 'function') timer.unref()
      return timer
    }

    function mountPanel(ctx, slots) {

      // Own stylesheet: one <style> element created and removed with this fiber.
      const styleEl = document.createElement('style')
      styleEl.setAttribute('data-dsh-plugin', 'instruction-memory')
      styleEl.textContent = CSS
      document.head.appendChild(styleEl)
      ctx.effect(() => () => {
        if (styleEl.parentNode) styleEl.parentNode.removeChild(styleEl)
      })

      // Locale adoption, path 1: a child fiber that runs as soon as (and as
      // long as) the official locale service exists — covering hosts where the
      // service publishes after this plugin activates. Hosts without the
      // service, or runtimes without ctx.inject, never run this; the built-in
      // fallback dictionaries keep the panel working either way.
      if (typeof ctx.inject === 'function') {
        try {
          ctx.inject(['locale'], (localeCtx) => {
            adoptLocaleService(peekLocaleService(localeCtx))
          })
        } catch (err) {
          // An exotic runtime: stay on the built-in fallback dictionaries.
        }
      }

      ctx.effect(() => slots.inject('settings.section', () => {
        // Path 2: this factory runs when the settings shell activates the
        // slot; the shell itself declares the locale service as a dependency,
        // so on a locale-aware host the service is already published by now.
        const svc = peekLocaleService()
        if (svc !== null) adoptLocaleService(svc)
        return slots.register(
          // `order` 1200 deliberately sits far above every official section
          // (general 0, models 10, plugins 15, agent-presets 20, archived-
          // sessions 25) and above the third-party ones in the wild (mnemon 20,
          // pet 30, market 40, prompt-optimizer 90, better-sidebar 100,
          // version-update 140). `settings.section` is a `list` slot, so a
          // duplicate order does not throw — it silently makes the render order
          // depend on registration timing. The previous value was 26, one above
          // the official tail: a single new official section would have collided.
          //
          // The label: with the official locale service a FUNCTION label is
          // re-evaluated by the locale-aware shell on every language switch
          // (resolveSlotLabel), so the nav entry follows the Language setting
          // live. Without the service (pre-locale hosts) it must stay a plain
          // string — those shells render options.label directly and a function
          // would crash their nav.
          {
            name: 'settings.section',
            id: 'instruction-memory',
            order: 1200,
            label: svc !== null ? () => t('section.label') : t('section.label'),
            locale: NS,
          },
          () => h(InstructionPanel, null),
        )
      }))
    }

    exports.name = 'instruction-memory'
    // Without this the runtime calls apply() immediately, before the slot
    // service is published, and the settings page silently never registers.
    exports.inject = ['slots']
    exports.apply = apply
    // Exposed for the contract test in verify.mjs.
    exports.__normalizeResult = normalizeResult
    exports.__draftIsDirty = draftIsDirty
    exports.__sameSnapshot = sameSnapshot
    exports.__confirmDiscard = confirmDiscard
    exports.__askConfirm = askConfirm
    // 1.6.4 mobile-shape hooks: the byte splitter and the "can a dialog be
    // believed here?" probe are the two pieces that decide whether a phone can
    // export and delete at all, so they are pinned in Node rather than left to
    // a device nobody has on the build machine.
    exports.__splitByBytes = splitByBytes
    exports.__splitForBridge = splitForBridge
    exports.__confirmDialogsAreTrustworthy = confirmDialogsAreTrustworthy
    exports.__islandChunkBytes = ISLAND_CHUNK_BYTES
    exports.__islandFrameLimit = ISLAND_FRAME_LIMIT
    exports.__hasIslandBridge = hasIslandBridge
    exports.__importSizeVerdict = importSizeVerdict
    exports.__nextBudgetText = nextBudgetText
    exports.__budgetMeter = budgetMeter
    exports.__parseTagInput = parseTagInput
    exports.__batchTagOutcome = batchTagOutcome
    exports.__relevanceTerms = relevanceTerms
    exports.__relevancePreview = relevancePreview
    exports.__sourceParseVerdict = sourceParseVerdict
    exports.__feedbackVerdict = feedbackVerdict
    exports.__diagnosticsText = diagnosticsText
    exports.__strings = STRINGS
    exports.__ns = NS
    exports.__dictionaryT = dictionaryT
    exports.__undoTtlMs = UNDO_TTL_MS
    return module.exports
  },
})
