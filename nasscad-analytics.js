/* Hosted-site GA4. Local and Windows editions do not load the Google tag. */
(function () {
  'use strict';
  if (!/^(?:www\.)?nasscad\.com$/i.test(window.location.hostname)) return;
  if (!/^https?:$/.test(window.location.protocol) || window.__nasscadAnalyticsLoaded) return;
  window.__nasscadAnalyticsLoaded = true;

  var ID = 'G-3181YHN32V', KEY = 'nasscad_analytics';
  var params = new URLSearchParams(window.location.search), referrerHost = '', optedOut = false;
  try { referrerHost = new URL(document.referrer).hostname; } catch (_) {}
  var fromSchool = /(^|\.)(classlink\.com|clever\.com|schoology\.com|instructure\.com)$/i.test(referrerHost)
                || /^classroom\.google\.com$/i.test(referrerHost);
  var askOff = params.get('edu') === '1' || params.get('analytics') === 'off';
  try {
    if (fromSchool || askOff) window.localStorage.setItem(KEY, 'off');
    else if (params.get('analytics') === 'on') window.localStorage.removeItem(KEY);
    optedOut = window.localStorage.getItem(KEY) === 'off';
  } catch (_) {}
  if (fromSchool || askOff || navigator.globalPrivacyControl === true || navigator.doNotTrack === '1' || window.doNotTrack === '1') optedOut = true;
  if (optedOut) return;

  function publicURL(value) {
    if (!value) return '';
    try { var url = new URL(value, window.location.href); return /^https?:$/.test(url.protocol) ? url.origin + url.pathname : ''; }
    catch (_) { return ''; }
  }
  // Fixed, low-cardinality fields. Never send model names, source code or errors.
  var allowed = new Set(('feature engine_version backend runtime edit mode result status duration_ms triangle_count file_format bytes app_version source_page link_url page event_category file_ext from convert_to object_count export_scope file_count size_bucket failed_count duration_s medusa demo generator').split(' '));
  window.dataLayer = window.dataLayer || [];
  window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
  window.nasscadTrackEvent = function (name, parameters) {
    try {
      if (!/^[a-z][a-z0-9_]{0,39}$/.test(name)) return;
      var data = { send_to: ID };
      Object.keys(parameters || {}).forEach(function (key) {
        if (!allowed.has(key)) return;
        var value = parameters[key];
        if (key === 'link_url') value = publicURL(value);
        if (typeof value === 'string') data[key] = value.slice(0,100);
        else if (typeof value === 'boolean') data[key] = value;
        else if (typeof value === 'number' && isFinite(value)) data[key] = value;
      });
      if (/^openscad_/.test(name)) data.feature = 'openscad';
      window.gtag('event', name, data);
    } catch (_) { /* Measurement must not interrupt CAD. */ }
  };
  window.gtag('js', new Date());
  var config = {
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    page_location: publicURL(window.location.href),
    page_referrer: publicURL(document.referrer),
    content_group: /\/openscad-online\.html$/.test(window.location.pathname) || params.has('openscad') ? 'openscad' : 'nasscad'
  };
  // Preserve campaign attribution without forwarding unrelated URL parameters.
  Object.keys({ utm_source: 1, utm_medium: 1, utm_campaign: 1, utm_id: 1, utm_term: 1, utm_content: 1 }).forEach(function (key) {
    var fields = { utm_source: 'campaign_source', utm_medium: 'campaign_medium', utm_campaign: 'campaign_name', utm_id: 'campaign_id', utm_term: 'campaign_term', utm_content: 'campaign_content' };
    if (params.has(key)) config[fields[key]] = params.get(key).slice(0,100);
  });
  window.gtag('config', ID, config);
  var script = document.createElement('script');
  script.src = 'https://www.googletagmanager.com/gtag/js?id=' + ID;
  script.async = true;
  document.head.appendChild(script);

  // One shared CTA listener replaces the repeated per-page snippets.
  document.addEventListener('click', function (event) {
    var target = event.target && (event.target.nodeType === 1 ? event.target : event.target.parentElement);
    var link = target && target.closest && target.closest('a[href]');
    if (!link || link.origin !== window.location.origin) return;
    var query = new URLSearchParams(link.search), name = null, data = { source_page: window.location.pathname, link_url: link.href };
    if (/\/NASSCAD_V4_7_0\.htm$/.test(link.pathname)) {
      if (query.has('openscad')) { name = 'openscad_launch'; data.feature = 'openscad'; }
      else if (query.has('gen')) { name = 'generator_link'; data.generator = query.get('gen'); }
      else if (query.has('demo')) { name = 'demo_open'; data.demo = query.get('demo'); }
      else name = 'launch_browser';
    } else if (/\/NASSCAD-4\.7\.0-Setup-x64\.exe$/.test(link.pathname)) name = 'download_setup';
    else if (/\/NASSCAD-4\.7\.0-Portable-x64\.exe$/.test(link.pathname)) name = 'download_portable';
    else if (/\/openscad-online\.html$/.test(link.pathname)) name = 'openscad_guide';
    if (name) window.nasscadTrackEvent(name, data);
  });
})();
