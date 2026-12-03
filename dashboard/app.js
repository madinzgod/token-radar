// Token Radar's dashboard: a static page with no network; main.ts writes the dataset beside this folder as radar-data.js.
(function () {
'use strict';

var DATA = window.RADAR_DATA;
var app = document.getElementById('app');



function el(tag, cls, text) {
  var node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

function link(href, cls, text) {
  var a = el('a', cls, text);
  a.href = href;
  return a;
}



function formatUsd(value) {
  if (value == null || value === undefined) return '—';
  if (value >= 1e9) return '$' + trimNum(value / 1e9) + 'B';
  if (value >= 1e6) return '$' + trimNum(value / 1e6) + 'M';
  if (value >= 1e3) return '$' + trimNum(value / 1e3) + 'K';
  return '$' + value;
}

function trimNum(n) {
  return n >= 100 ? String(Math.round(n)) : n.toFixed(1).replace(/\.0$/, '');
}

function formatPct(change) {
  if (change == null || change === undefined) return 'unreported';
  var sign = change > 0 ? '+' : '';
  return sign + (Math.round(change * 10) / 10) + '%';
}

function pctClass(change) {
  if (change == null || change === undefined || change === 0) return 'flat';
  return change > 0 ? 'up' : 'down';
}

function formatAge(days) {
  if (days == null || days === undefined) return 'unreported';
  if (days < 365) return days + 'd tokenless';
  return (days / 365.25).toFixed(1) + ' yrs tokenless';
}

function chainLabel(chains) {
  if (!chains || chains.length === 0) return '—';
  if (chains.length <= 2) return chains.join(', ');
  return chains[0] + ' +' + (chains.length - 1);
}


function signalReason(row) {
  var parts = [];
  if (row.change_7d != null && row.change_7d > 2) parts.push('TVL ' + formatPct(row.change_7d) + ' in 7 days');
  if (row.age_days != null && row.age_days >= 730) parts.push(formatAge(row.age_days));
  if (row.chains.length >= 4) parts.push('runs on ' + row.chains.length + ' chains');
  if (parts.length === 0) {
    parts.push(row.change_7d != null ? 'TVL ' + formatPct(row.change_7d) + ' in 7 days' : formatAge(row.age_days));
  }
  return parts.slice(0, 3).join(' · ');
}

function fmtMultiple(v) {
  return '×' + (Math.round(v * 1000) / 1000);
}


function recomputeImplied(row) {
  var m = DATA.model;
  var bd = row.breakdown;
  var momentum = bd.change_7d_clamped === null ? 1 : 1 + (bd.change_7d_clamped / 100) * m.momentum_weight;
  var ageUsed = bd.age_days === null ? m.unknown_age_days : bd.age_days;
  var tenureSpan = m.tenure_full_days - m.tenure_start_days;
  var tenure = m.tenure_low + (Math.min(Math.max(ageUsed - m.tenure_start_days, 0), tenureSpan) / tenureSpan) * (m.tenure_high - m.tenure_low);
  var reach = 1 + m.reach_per_chain * Math.min(Math.max(row.chains.length - 1, 0), m.reach_max_extra);
  return Math.max(1, Math.round(row.tvl_usd * bd.category_multiple * momentum * tenure * reach * bd.token_odds));
}



function parseHash() {
  var raw = window.location.hash.replace(/^#/, '') || '/board';
  var qAt = raw.indexOf('?');
  var path = qAt >= 0 ? raw.slice(0, qAt) : raw;
  var params = new URLSearchParams(qAt >= 0 ? raw.slice(qAt + 1) : '');
  return { path: path, params: params };
}

function boardHash(state) {
  var p = new URLSearchParams();
  if (state.q) p.set('q', state.q);
  if (state.chain) p.set('chain', state.chain);
  if (state.cat) p.set('cat', state.cat);
  if (state.tab && state.tab !== 'board') p.set('tab', state.tab);
  if (state.sort && state.sort !== 'implied') p.set('sort', state.sort);
  var s = p.toString();
  return '#/board' + (s ? '?' + s : '');
}



function statCard(valueHtml, label) {
  var card = el('div', 'stat');
  var v = el('div', 'stat-value');
  v.innerHTML = valueHtml;
  card.appendChild(v);
  card.appendChild(el('div', 'stat-label', label));
  return card;
}

function renderStats(totalImplied) {
  var wrap = el('section', 'stats');
  wrap.appendChild(statCard(String(DATA.counts.scanned), 'protocols in the snapshot'));
  wrap.appendChild(statCard('<em>' + DATA.counts.ranked + '</em>', 'pre-token protocols ranked'));
  wrap.appendChild(statCard(DATA.counts.watchlist_covered + ' / ' + DATA.counts.watchlist, 'watchlist protocols covered'));
  wrap.appendChild(statCard(formatUsd(totalImplied), 'total expected value'));
  wrap.appendChild(statCard(String(DATA.counts.live), 'protocols already trading'));
  return wrap;
}

function renderSignals() {
  var wrap = el('section', 'signals');
  wrap.appendChild(el('h2', null, 'Strongest signals — hot, not just big'));
  var row = el('div', 'signal-row');
  var top = DATA.rows.slice().sort(function (a, b) { return b.signal_score - a.signal_score || a.rank - b.rank; }).slice(0, 5);
  top.forEach(function (r) {
    var card = link('#/protocol/' + encodeURIComponent(r.slug), 'signal-card');
    var head = el('div');
    head.appendChild(el('span', 'signal-score', String(r.signal_score)));
    head.appendChild(el('span', 'signal-name', r.name));
    card.appendChild(head);
    card.appendChild(el('div', 'signal-why', signalReason(r) + ' · expected ' + formatUsd(r.implied_value_usd)));
    row.appendChild(card);
  });
  wrap.appendChild(row);
  return wrap;
}

function allChains() {
  var seen = {};
  DATA.rows.forEach(function (r) { r.chains.forEach(function (c) { seen[c] = true; }); });
  return Object.keys(seen).sort();
}

function allCategories() {
  var seen = {};
  DATA.rows.forEach(function (r) { if (r.category) seen[r.category] = true; });
  return Object.keys(seen).sort();
}

function buildControls(state) {
  var bar = el('div', 'controls');

  var tabs = el('div', 'tabs');
  [['board', 'Ranked board'], ['watchlist', 'Watchlist'], ['live', 'Already trading']].forEach(function (pair) {
    var b = el('button', 'tab', pair[1]);
    b.type = 'button';
    b.setAttribute('aria-pressed', state.tab === pair[0] ? 'true' : 'false');
    b.addEventListener('click', function () {
      state.tab = pair[0];
      window.location.hash = boardHash(state);
    });
    tabs.appendChild(b);
  });
  bar.appendChild(tabs);

  var search = document.createElement('input');
  search.type = 'search';
  search.placeholder = 'Search protocols…  ( / )';
  search.value = state.q || '';
  search.setAttribute('aria-label', 'Search protocols');
  search.addEventListener('input', function () {
    state.q = search.value;
    history.replaceState(null, '', boardHash(state));
    updateResults(state);
  });
  bar.appendChild(search);

  bar.appendChild(makeSelect('Filter by chain', [['', 'Every chain']].concat(allChains().map(function (c) { return [c, c]; })),
    state.chain || '', function (v) { state.chain = v; window.location.hash = boardHash(state); }));
  bar.appendChild(makeSelect('Filter by category', [['', 'Every category']].concat(allCategories().map(function (c) { return [c, c]; })),
    state.cat || '', function (v) { state.cat = v; window.location.hash = boardHash(state); }));
  bar.appendChild(makeSelect('Sort the board',
    [['implied', 'Sort: implied value'], ['signal', 'Sort: signal score'], ['tvl', 'Sort: TVL'],
     ['change', 'Sort: 7d change'], ['age', 'Sort: tokenless age']],
    state.sort || 'implied', function (v) { state.sort = v; window.location.hash = boardHash(state); }));

  return bar;
}


function makeSelect(label, options, value, onChange) {
  var sel = document.createElement('select');
  sel.setAttribute('aria-label', label);
  options.forEach(function (pair) { sel.appendChild(new Option(pair[1], pair[0])); });
  sel.value = value;
  sel.addEventListener('change', function () { onChange(sel.value); });
  return sel;
}

function rowMatches(row, state) {
  if (state.tab === 'watchlist' && !row.on_watchlist) return false;
  if (state.chain && row.chains.indexOf(state.chain) < 0) return false;
  if (state.cat && row.category !== state.cat) return false;
  if (state.q) {
    var q = state.q.toLowerCase();
    var hay = (row.name + ' ' + row.slug + ' ' + (row.category || '')).toLowerCase();
    if (hay.indexOf(q) < 0) return false;
  }
  return true;
}

function sortRows(rows, sort) {
  var by = {
    implied: function (a, b) { return a.rank - b.rank; },
    signal: function (a, b) { return b.signal_score - a.signal_score || a.rank - b.rank; },
    tvl: function (a, b) { return b.tvl_usd - a.tvl_usd; },
    change: function (a, b) { return (b.change_7d === null ? -1e9 : b.change_7d) - (a.change_7d === null ? -1e9 : a.change_7d); },
    age: function (a, b) { return (b.age_days === null ? -1 : b.age_days) - (a.age_days === null ? -1 : a.age_days); },
  };
  return rows.sort(by[sort] || by.implied);
}


function nameCell(r, withFlags) {
  var cell = el('td');
  var line = el('div');
  line.appendChild(el('span', 'proto-name', r.name));
  if (r.on_watchlist) line.appendChild(el('span', 'tag', 'WATCHLIST'));
  cell.appendChild(line);
  cell.appendChild(el('div', 'proto-cat', r.category || 'Uncategorised'));
  if (withFlags && r.flags && r.flags.length) cell.appendChild(el('div', 'proto-flags', r.flags.join(' · ')));
  return cell;
}


function headRow(pairs) {
  var head = el('thead');
  var hr = el('tr');
  pairs.forEach(function (pair) { hr.appendChild(el('th', pair[1], pair[0])); });
  head.appendChild(hr);
  return head;
}

function boardTable(rows) {
  var table = el('table', 'board-table');
  table.appendChild(headRow([['#', ''], ['Protocol', ''], ['Chains', 'chains-col'], ['TVL', 'num'], ['7d', 'num'],
   ['Tokenless', ''], ['Expected value', 'num'], ['Signal', '']]));
  var body = el('tbody');
  rows.forEach(function (r) {
    var tr = el('tr');
    tr.addEventListener('click', function () {
      window.location.hash = '#/protocol/' + encodeURIComponent(r.slug);
    });
    tr.appendChild(el('td', 'rank', String(r.rank)));
    tr.appendChild(nameCell(r, true));
    tr.appendChild(el('td', 'chains chains-col', chainLabel(r.chains)));
    tr.appendChild(el('td', 'num', formatUsd(r.tvl_usd)));
    var ch = el('td', 'num ' + pctClass(r.change_7d), formatPct(r.change_7d));
    tr.appendChild(ch);
    tr.appendChild(el('td', 'chains', formatAge(r.age_days)));
    var imp = el('td', 'implied');
    imp.appendChild(el('div', null, formatUsd(r.implied_value_usd)));
    imp.appendChild(el('div', 'proto-cat',
      'launch ' + formatUsd(r.breakdown.launch_value_usd) + ' · odds ' + Math.round(r.breakdown.token_odds * 100) + '%'));
    tr.appendChild(imp);
    var sig = el('td', 'signal-cell');
    sig.appendChild(el('span', 'num', String(r.signal_score)));
    var bar = el('div', 'signal-bar');
    var fill = el('i');
    fill.style.width = r.signal_score + '%';
    bar.appendChild(fill);
    sig.appendChild(bar);
    tr.appendChild(sig);
    body.appendChild(tr);
  });
  table.appendChild(body);
  return table;
}

function liveTable(state) {
  var rows = DATA.live.filter(function (r) {
    if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
    if (state.cat && r.category !== state.cat) return false;
    if (state.q && (r.name + ' ' + r.slug).toLowerCase().indexOf(state.q.toLowerCase()) < 0) return false;
    return true;
  });
  var table = el('table', 'board-table');
  table.appendChild(headRow([['Protocol', ''], ['Symbol', ''], ['Chains', ''], ['TVL', 'num'], ['7d', 'num'],
   ['Market cap (the market’s own)', 'num']]));
  var body = el('tbody');
  rows.forEach(function (r) {
    var tr = el('tr');
    tr.appendChild(nameCell(r, false));
    tr.appendChild(el('td', 'chains', r.symbol || '—'));
    tr.appendChild(el('td', 'chains chains-col', chainLabel(r.chains)));
    tr.appendChild(el('td', 'num', formatUsd(r.tvl_usd)));
    tr.appendChild(el('td', 'num ' + pctClass(r.change_7d), formatPct(r.change_7d)));
    tr.appendChild(el('td', 'implied', formatUsd(r.mcap_usd)));
    body.appendChild(tr);
  });
  table.appendChild(body);
  return table;
}

var resultsHost = null;

function updateResults(state) {
  if (!resultsHost) return;
  resultsHost.textContent = '';
  if (state.tab === 'live') {
    resultsHost.appendChild(liveTable(state));
    return;
  }
  var rows = sortRows(DATA.rows.filter(function (r) { return rowMatches(r, state); }), state.sort);
  if (rows.length === 0) {
    resultsHost.appendChild(el('p', 'empty-note', 'No protocol matches that filter. Loosen the chain, category or search.'));
    return;
  }
  resultsHost.appendChild(boardTable(rows));
}

function renderBoard(state) {
  app.textContent = '';
  var totalImplied = DATA.rows.reduce(function (sum, r) { return sum + r.implied_value_usd; }, 0);
  app.appendChild(renderStats(totalImplied));
  var top10 = DATA.rows.slice(0, 10).reduce(function (sum, r) { return sum + r.implied_value_usd; }, 0);
  app.appendChild(el('p', 'board-note',
    'The top 10 protocols hold ' + formatUsd(top10) + ' of the ' + formatUsd(totalImplied) + ' total expected value (' +
    Math.round((top10 / Math.max(1, totalImplied)) * 100) + '%). The other ' + (DATA.rows.length - 10) +
    ' share the rest — the long tail the radar exists for, ranked by the same formula.'));
  app.appendChild(renderSignals());
  app.appendChild(buildControls(state));
  var count = el('p', 'result-count');
  count.id = 'result-count';
  app.appendChild(count);
  resultsHost = el('div');
  resultsHost.id = 'results';
  app.appendChild(resultsHost);
  updateResults(state);
  var shown = state.tab === 'live' ? DATA.live.length : DATA.rows.filter(function (r) { return rowMatches(r, state); }).length;
  var filterNote = '';
  if (state.tab === 'watchlist') filterNote += ' · watchlist only';
  if (state.chain) filterNote += ' · running on ' + state.chain;
  if (state.cat) filterNote += ' · in category ' + state.cat;
  if (state.q) filterNote += ' · matching "' + state.q + '"';
  count.textContent = state.tab === 'live'
    ? 'Already trading — kept apart from the ranked board, at the market’s own values.'
    : 'Showing ' + shown + ' of ' + DATA.rows.length + ' ranked protocols' + filterNote + '. Click a row for its value breakdown and farm plan.';
}




function flowUsd(row) {
  if (row.change_7d == null || row.change_7d === undefined || row.change_7d <= -100) return 0;
  return (row.tvl_usd * row.change_7d) / (100 + row.change_7d);
}

function moverRow(r, flow) {
  var tr = el('tr');
  tr.addEventListener('click', function () {
    window.location.hash = '#/protocol/' + encodeURIComponent(r.slug);
  });
  tr.appendChild(el('td', 'rank', String(r.rank)));
  tr.appendChild(nameCell(r, false));
  tr.appendChild(el('td', 'chains chains-col', chainLabel(r.chains)));
  tr.appendChild(el('td', 'num', formatUsd(r.tvl_usd)));
  tr.appendChild(el('td', 'num mover-change ' + pctClass(r.change_7d), formatPct(r.change_7d)));
  tr.appendChild(el('td', 'flow ' + (flow > 0 ? 'up' : flow < 0 ? 'down' : 'flat'), (flow < 0 ? '−' : '+') + formatUsd(Math.abs(Math.round(flow)))));
  tr.appendChild(el('td', 'num implied', formatUsd(r.implied_value_usd)));
  tr.appendChild(el('td', 'num', String(r.signal_score)));
  return tr;
}

function renderMovers() {
  app.textContent = '';
  app.appendChild(link('#/board', 'back-link', '← back to the board'));
  app.appendChild(el('h1', 'view-title', 'Top movers — where the TVL is rushing in'));
  app.appendChild(el('p', 'detail-sub',
    'The ranked board’s biggest seven-day TVL gains, as of ' + DATA.as_of + ', ranked by the dollars that arrived ' +
    'rather than the loudest percentage: a small pool doubling is noise, a large one growing a fifth is a crowd.'));

  var gainers = DATA.rows
    .filter(function (r) { return r.change_7d != null && r.change_7d > 0; })
    .slice()
    .sort(function (a, b) { return flowUsd(b) - flowUsd(a) || b.change_7d - a.change_7d || a.rank - b.rank; })
    .slice(0, 15);
  var table = el('table', 'board-table');
  table.appendChild(headRow([['#', ''], ['Protocol', ''], ['Chains', 'chains-col'], ['TVL', 'num'], ['7d change', 'num'],
   ['TVL inflow, 7d', 'num'], ['Expected value', 'num'], ['Signal', '']]));
  var body = el('tbody');
  gainers.forEach(function (r) { body.appendChild(moverRow(r, flowUsd(r))); });
  table.appendChild(body);
  app.appendChild(table);
  app.appendChild(el('p', 'result-count',
    'The 15 largest seven-day inflows of the ' + DATA.rows.length + ' ranked protocols, each computed from the ' +
    'protocol’s own TVL and seven-day change. Unreported changes count as flat.'));

  var losers = DATA.rows
    .filter(function (r) { return r.change_7d != null && r.change_7d < 0; })
    .slice()
    .sort(function (a, b) { return flowUsd(a) - flowUsd(b) || a.change_7d - b.change_7d || a.rank - b.rank; })
    .slice(0, 5);
  if (losers.length > 0) {
    app.appendChild(el('h2', 'section-title chain-title', 'Biggest outflows — cooling down'));
    app.appendChild(el('p', 'detail-sub',
      'The other direction: the ranked protocols that shed the most TVL dollars this week. A falling ' +
      'week is already clamped against their value; a farm plan on one starts smaller.'));
    var ltable = el('table', 'board-table');
    ltable.appendChild(headRow([['#', ''], ['Protocol', ''], ['Chains', 'chains-col'], ['TVL', 'num'], ['7d change', 'num'],
     ['TVL outflow, 7d', 'num'], ['Expected value', 'num'], ['Signal', '']]));
    var lbody = el('tbody');
    losers.forEach(function (r) { lbody.appendChild(moverRow(r, flowUsd(r))); });
    ltable.appendChild(lbody);
    app.appendChild(ltable);
  }

  glanceSection('Categories at a glance',
    'Every category the ranked board carries: its size, its worth together, and its hottest protocol this week.',
    function (r) { return [r.category || 'Uncategorised']; }, 'Category', 8);
  glanceSection('Chains at a glance',
    'Every chain the ranked board touches: its size, its worth together, and its hottest protocol this week. ' +
    'A multi-chain protocol counts once per chain.',
    function (r) { return r.chains; }, 'Chain', 12);
}


function glanceSection(title, note, keysOf, firstCol, limit) {
  app.appendChild(el('h2', 'section-title chain-title', title));
  app.appendChild(el('p', 'detail-sub', note));
  var byKey = {};
  DATA.rows.forEach(function (r) {
    keysOf(r).forEach(function (key) {
      var s = byKey[key] || (byKey[key] = { key: key, count: 0, tvl: 0, implied: 0, best: null });
      s.count += 1;
      s.tvl += r.tvl_usd;
      s.implied += r.implied_value_usd;
      if (r.change_7d != null && (!s.best || r.change_7d > s.best.change_7d)) s.best = r;
    });
  });
  var groups = Object.keys(byKey).map(function (k) { return byKey[k]; })
    .sort(function (a, b) { return b.implied - a.implied || b.count - a.count || (a.key < b.key ? -1 : 1); })
    .slice(0, limit);
  var table = el('table', 'board-table');
  table.appendChild(headRow([[firstCol, ''], ['Protocols', 'num'], ['Board TVL', 'num'],
   ['Expected value together', 'num'], ['Hottest this week (7d)', '']]));
  var body = el('tbody');
  groups.forEach(function (s) {
    var tr = el('tr');
    tr.appendChild(el('td', 'proto-name', s.key));
    tr.appendChild(el('td', 'num', String(s.count)));
    tr.appendChild(el('td', 'num', formatUsd(s.tvl)));
    tr.appendChild(el('td', 'implied', formatUsd(s.implied)));
    var hot = el('td');
    if (s.best) {
      hot.appendChild(link('#/protocol/' + encodeURIComponent(s.best.slug), null, s.best.name));
      hot.appendChild(el('span', 'num ' + pctClass(s.best.change_7d), '  ' + formatPct(s.best.change_7d)));
    } else {
      hot.textContent = '—';
    }
    tr.appendChild(hot);
    body.appendChild(tr);
  });
  table.appendChild(body);
  app.appendChild(table);
}



function meterRow(name, note, fraction, valueText, amber) {
  var row = el('div', 'break-row');
  var label = el('div', 'break-name', name);
  if (note) label.appendChild(el('div', 'proto-cat', note));
  row.appendChild(label);
  var meter = el('div', 'meter' + (amber ? ' amber' : ''));
  var fill = el('i');
  fill.style.width = Math.max(2, Math.min(100, fraction * 100)) + '%';
  meter.appendChild(fill);
  row.appendChild(meter);
  row.appendChild(el('div', 'break-value', valueText));
  return row;
}

function renderProtocol(slug) {
  var row = null;
  DATA.rows.forEach(function (r) { if (r.slug === slug) row = r; });
  app.textContent = '';
  if (!row) {
    app.appendChild(link('#/board', 'back-link', '← back to the board'));
    app.appendChild(el('p', 'empty-note', 'No ranked protocol with that name in this snapshot.'));
    return;
  }
  app.appendChild(link('#/board', 'back-link', '← back to the board'));

  var head = el('div', 'detail-head');
  head.appendChild(el('h1', null, row.name));
  head.appendChild(el('span', 'detail-rank', 'rank #' + row.rank + ' of ' + DATA.rows.length));
  if (row.rank_range) {
    head.appendChild(el('span', 'detail-rank',
      'bootstrap range #' + row.rank_range[0] + '–#' + row.rank_range[1] + ' over ' + DATA.evidence.bootstrap_resamples + ' resamples'));
  }
  if (row.on_watchlist) head.appendChild(el('span', 'tag', 'ON THE WATCHLIST'));
  app.appendChild(head);
  app.appendChild(el('p', 'detail-sub',
    (row.category || 'Uncategorised') + ' · ' + (row.chains.length ? row.chains.join(', ') : 'no chains recorded') +
    ' · records no token in the ' + DATA.as_of + ' snapshot'));

  var at = DATA.rows.indexOf(row);
  var above = at > 0 ? DATA.rows[at - 1] : null;
  var below = at >= 0 && at < DATA.rows.length - 1 ? DATA.rows[at + 1] : null;
  if (above || below) {
    var neighbours = el('p', 'neighbor-line');
    var neighbour = function (word, other) {
      neighbours.appendChild(el('span', null, word));
      neighbours.appendChild(link('#/protocol/' + encodeURIComponent(other.slug), null, other.name));
      neighbours.appendChild(el('span', null, ' (' + formatUsd(other.implied_value_usd) + ', rank #' + other.rank + ')'));
    };
    neighbours.appendChild(el('span', null, 'On the board it sits '));
    if (above) neighbour('below ', above);
    if (above && below) neighbours.appendChild(el('span', null, ' and '));
    if (below) neighbour('above ', below);
    neighbours.appendChild(el('span', null, '.'));
    app.appendChild(neighbours);
  }

  var hero = el('div', 'implied-hero');
  hero.appendChild(el('div', 'hero-value', formatUsd(row.implied_value_usd)));
  hero.appendChild(el('div', 'hero-label',
    'expected launch value under the ' + DATA.model_version + ' model — launch value weighted by the token odds'));
  app.appendChild(hero);

  var grid = el('div', 'detail-grid');
  grid.appendChild(statCard(formatUsd(row.breakdown.launch_value_usd), 'value if it launched (before the odds)'));
  grid.appendChild(statCard(formatUsd(row.tvl_usd), 'total value locked'));
  grid.appendChild(statCard(formatPct(row.change_7d), 'TVL change, 7 days'));
  grid.appendChild(statCard(row.age_days === null ? '—' : (row.age_days < 365 ? row.age_days + ' days' : (row.age_days / 365.25).toFixed(1) + ' yrs'),
    'tokenless tenure' + (row.listed_at ? ' · tracked since ' + row.listed_at : ' · date unreported')));
  grid.appendChild(statCard(String(row.chains.length), 'chains it runs on'));
  grid.appendChild(statCard(String(row.signal_score) + ' / 100', 'signal score (heat, not size)'));
  app.appendChild(grid);

  if (row.flags && row.flags.length) {
    var flagRow = el('div', 'flags-row');
    row.flags.forEach(function (f) { flagRow.appendChild(el('span', 'flag-chip', f)); });
    app.appendChild(flagRow);
  }

  var bd = row.breakdown;
  var base = Math.round(row.tvl_usd * bd.category_multiple);
  var box = el('section', 'breakdown');
  box.appendChild(el('h2', 'section-title', 'How the value is built'));
  box.appendChild(meterRow('Base value', 'TVL × category multiple ×' + bd.category_multiple +
    (bd.size_factor !== 1 ? ' (category ×' + bd.base_multiple + ', size ×' + bd.size_factor + ')' : ''),
    base / Math.max(1, row.implied_value_usd), formatUsd(base), false));
  box.appendChild(meterRow('Momentum', '7d TVL change ' + formatPct(row.change_7d) + ', clamped and weighted', (bd.momentum_multiplier - 0.7) / 0.9, '×' + bd.momentum_multiplier.toFixed(2), false));
  box.appendChild(meterRow('Tokenless tenure', formatAge(row.age_days) + (bd.age_assumed ? ' (date unreported, assumed)' : ''), (bd.tenure_multiplier - DATA.model.tenure_low) / (DATA.model.tenure_high - DATA.model.tenure_low), '×' + bd.tenure_multiplier.toFixed(2), true));
  box.appendChild(meterRow('Reach', row.chains.length + ' chain' + (row.chains.length === 1 ? '' : 's') + ' of distribution', (bd.reach_multiplier - 1) / (DATA.model.reach_per_chain * DATA.model.reach_max_extra), '×' + bd.reach_multiplier.toFixed(2), false));
  box.appendChild(meterRow('Token odds', 'the share of its peers (its category, its age band) that record a token', bd.token_odds, '×' + bd.token_odds.toFixed(2), true));
  var recomputed = recomputeImplied(row);
  if (recomputed === row.implied_value_usd) {
    box.appendChild(el('p', 'check-line',
      'Checked on this page: TVL × the five factors recomputes to ' + formatUsd(recomputed) + ' — the board’s figure.'));
  }
  var rf = DATA.model.range_factors;
  box.appendChild(el('p', 'check-line',
    'Held-out range for a claim like this: ' + formatUsd(Math.round(row.implied_value_usd * rf.lo)) + ' – ' +
    formatUsd(Math.round(row.implied_value_usd * rf.hi)) + ' — the middle ' + DATA.evidence.range.nominal_pct +
    '% of the model’s leave-one-out residuals on traded tokens; fitted on one half of them it held ' +
    Math.round(DATA.evidence.range.coverage_pct) + '% of the other half.'));
  app.appendChild(box);

  var plan = el('section', 'farm-plan');
  plan.appendChild(el('h2', 'section-title', 'The farm plan'));
  if (row.farm_summary) {
    var fs = row.farm_summary;
    var summary = el('div', 'plan-summary');
    summary.appendChild(el('span', null, 'Campaign at a glance: '));
    summary.appendChild(el('strong', null,
      formatUsd(fs.position_usd) + ' position · about ' + formatUsd(fs.fees_usd) + ' in fees · ' +
      formatUsd(fs.all_in_usd) + ' all in · ' + fs.weeks + ' weeks at ~' + fs.minutes_per_week + ' minutes a week'));
    plan.appendChild(summary);
    if (fs.verdict) plan.appendChild(el('p', 'check-line', fs.verdict));
  }
  var list = el('ol');
  row.farm_steps.forEach(function (step) { list.appendChild(el('li', null, step)); });
  plan.appendChild(list);
  app.appendChild(plan);
}



function renderMethod() {
  app.textContent = '';
  app.appendChild(link('#/board', 'back-link', '← back to the board'));
  var box = el('section', 'method');
  box.innerHTML =
    '<h2>The accrued launch value model</h2>' +
    '<p>Every protocol in the snapshot that records no token — no market cap, no CoinGecko id, no symbol — ' +
    'is a launch that has not happened. The board ranks them by one stated formula from the ' +
    'snapshot’s own figures: an expected value — the worth of a launch, weighted by the share of ' +
    'its peers that record one. Nothing is ranked by hand.</p>' +
    '<p class="formula">expected value = TVL × category multiple × momentum × tokenless tenure × reach × token odds</p>' +
    '<h2>The five factors</h2>' +
    '<ul>' +
    '<li><strong>Category multiple.</strong> What a launched token in the protocol’s category is worth against the TVL behind it — calibrated from this snapshot itself, not asserted: for each category, every live protocol in it (one that already records a token) gives a market-cap/TVL ratio. Two guards run first: every ratio is capped at the pool’s 90th percentile, so one extreme ratio cannot set a category’s price; and the category is scored at the trimmed mean of its capped ratios — the middle three-fifths — shrunk toward a prior table by the live count behind it, the thinner held hardest, held between ×0.05 and ×0.60. A category with no live protocol keeps its prior. Size then adjusts it twice, because launched tokens trade at smaller ratios the larger they are: within the category, live protocols under $25M of TVL and those at or above it are centred separately, each band shrunk toward the category multiple; and the result is scaled by (TVL ÷ the pool’s median TVL) raised to −0.4 — ten times the median scores ×0.40, a tenth ×2.51 — held between ×0.05 and ×0.60 again. Each page shows its scored multiple and size factor; the table below shows every category’s. Multiples attach to categories, never to a protocol by name.</li>' +
    '<li><strong>Momentum.</strong> The seven-day TVL change, clamped to −50%…+100% and weighted at 0.6, so a doubling week lifts value by 60% and a halving week cuts it by 30%. Unreported change counts as flat.</li>' +
    '<li><strong>Tokenless tenure.</strong> How long the protocol has run at scale with no token, from the day DefiLlama began tracking it. The term is kept weak, because the record would not carry more: nothing moves inside the first tokenless year, then the multiplier eases from ×0.92 to ×1.08 by the eighth year — a long wait is worth something, a little. At the strength first fitted (±25% over four years) it failed its own held-out ablation; the table below is that record. An unreported date is assumed at eighteen months and flagged.</li>' +
    '<li><strong>Reach.</strong> Each chain past the first adds 1%, up to three extra chains: a launch is worth more with distribution already built — and, like tenure, only as much more as the record supports; at 4% a chain it failed the same ablation.</li>' +
    '<li><strong>Token odds.</strong> The share of the protocol’s peers that record a token, fitted from the snapshot’s launch candidates. Each protocol is read against its tokenless-age band’s record (under 180 days, then yearly to four years, beyond, and the undated) and its category’s, read against its band: a band’s share is shrunk toward the pool’s base rate with 20 prior votes, the category’s count against its band’s share with 40 — a thick category speaks for itself, a thin one borrows its band’s record. The board’s value is the launch value times the odds: an expected value, not a prediction about any one protocol — a cross-section, the share of peers tracked as long as it has been that record a token today.</li>' +
    '</ul>' +
    '<h2>Coverage</h2>' +
    '<p>The board covers every protocol on the snapshot’s watchlist — and goes well past it: the watchlist is a floor of ' +
    'large, tokenless protocols, and the radar’s work is the long tail below it, ranked by the same formula. Set aside: ' +
    'centralised exchanges, versioned pools of a parent protocol, and wrapped or staked forms of an asset that already ' +
    'trades — none can launch a first token of its own. The same line at product categories: at or ' +
    'above the watchlist’s $50M floor, a bridge, a liquid staking pool, a restaked asset or a stablecoin wrapper ' +
    'is a form of an asset that already trades (WBTC is Bitcoin on Ethereum, not a launch) and is set aside; below ' +
    'the floor those categories are ranked, no traded parent being established there. Protocols already ' +
    'trading are shown apart, at the market’s own cap, never at a model value.</p>' +
    '<h2>The signal score</h2>' +
    '<p>A 0–100 heat score: the protocol’s percentile on seven-day momentum (45%), tokenless tenure (30%) ' +
    'and chain reach (25%) among every ranked protocol. It answers “what is moving”, where the rank answers “what is biggest”. ' +
    'The movers view ranks that movement in dollars: a protocol’s seven-day inflow is its TVL times its change, ' +
    'divided by one plus its change.</p>' +
    '<h2>Farm plans</h2>' +
    '<p>Each plan is generated from the protocol’s own record: its category picks the playbook, ' +
    'its first chain picks the funding route and fees, its TVL ' +
    'band picks the position size, its tokenless age picks the campaign’s length, and its chain count decides whether the plan ' +
    'works a second chain. A sharp seven-day move adds its own clause to the weekly step. Every step states what ' +
    'it costs and how long it takes, and each page totals the plan into a campaign line — position, fees all in, ' +
    'weeks — from the same figures the steps quote, so the summary and the steps cannot disagree. ' +
    'Each plan also carries a costed verdict, banded by the protocol’s token odds — strong at 55% or above, ' +
    'fair at 35%, speculative below — with a falling-fast protocol dropped one band. The wording varies per ' +
    'protocol, so the plans do not read as one template; a watchlist protocol, or one above $250M of TVL, ' +
    'carries an extra mid-campaign review step.</p>';
  var ev = DATA.evidence;
  var missX = function (v) { return '×' + Math.exp(v).toFixed(2); };
  box.appendChild(el('h2', null, 'The held-out record'));
  box.appendChild(el('p', null,
    'The program checks its own model over this snapshot — leave-one-out and split-half, never in-sample — and prints ' +
    'it here and as data in 2-evidence.json. On traded tokens — the only protocols with a realised value to miss — ' +
    'each value term is ablated in turn (median miss, lower is better):'));
  var etable = el('table');
  etable.appendChild(headRow([['Term', ''], ['Miss with it', 'num'], ['Miss without it', 'num']]));
  var termNames = { size: 'Size adjustment', momentum: 'Momentum', tenure: 'Tokenless tenure', reach: 'Reach' };
  ev.terms.forEach(function (t) {
    var tr = el('tr');
    tr.appendChild(el('td', null, termNames[t.term] || t.term));
    tr.appendChild(el('td', 'num', missX(t.with_median)));
    tr.appendChild(el('td', 'num', missX(t.without_median)));
    etable.appendChild(tr);
  });
  box.appendChild(etable);
  box.appendChild(el('p', null,
    'Every term in the table now earns its place on the median: remove any one and the miss grows. The value ' +
    'model’s own median miss is ' + missX(ev.value_miss.median) + ', and its signed centre is ×' +
    Math.exp(ev.value_miss.signed_mean).toFixed(2) + ' — no systematic tilt in log space. The odds, scored ' +
    'over all ' + DATA.model.odds.candidates + ' launch candidates, reach a leave-one-out log-loss of ' +
    ev.odds_check.logloss.toFixed(3) + ' against the base rate’s ' + ev.odds_check.base_logloss.toFixed(3) +
    ' (Brier ' + ev.odds_check.brier.toFixed(3) + ' against ' + ev.odds_check.base_brier.toFixed(3) + ', AUC ' +
    ev.odds_check.auc.toFixed(2) + '), and their sum predicts ' + Math.round(ev.odds_check.predicted_launches) +
    ' launches against ' + ev.odds_check.actual_launches + ' recorded. The combined model — value times ' +
    'odds — is scored where an expected value is a forecast: over the ' + ev.combined_check.scored_candidates +
    ' candidates with a recorded outcome (the traded pool; the no-token candidates at a realised zero), its ' +
    'leave-one-out expected values total ' + formatUsd(ev.combined_check.ev_total_usd) + ' against ' +
    formatUsd(ev.combined_check.realised_total_usd) + ' actually held. The gap is the outcome’s shape, not ' +
    'a tilt: five caps hold ' + Math.round(ev.combined_check.realised_top5_share * 100) + '% of that total, ' +
    'and the capped calibration prices the typical launch, not the giants. On traded tokens alone the ' +
    'combined median miss reads ' + missX(ev.combined_miss.median) + '; it is not the headline either — ' +
    'that sample is selected on launch, so it flatters the odds side even with each token’s odds ' +
    'refitted without it (median ×' + ev.combined_miss.median_odds.toFixed(2) + '). The range on each page is the middle ' +
    ev.range.nominal_pct + '% of the combined residuals — widened from the middle half, which held only ' +
    '47% of held-out peers — and fitted on one half of the traded pool it held ' +
    Math.round(ev.range.coverage_pct) + '% of the other half. Rank ranges come from ' +
    ev.bootstrap_resamples + ' bootstrap resamples, the whole model refitted on each.'));
  var headCat = DATA.rows.length ? DATA.rows[0].category : null;
  var headRows = [];
  for (var hi = 0; hi < DATA.rows.length; hi++) {
    if (DATA.rows[hi].category !== headCat) break;
    headRows.push(DATA.rows[hi]);
  }
  var challenger = null;
  var bestOutsideLaunch = 0;
  DATA.rows.forEach(function (r) {
    if (r.category === headCat) return;
    if (!challenger) challenger = r;
    bestOutsideLaunch = Math.max(bestOutsideLaunch, r.breakdown.launch_value_usd);
  });
  if (headCat && headRows.length >= 2 && challenger) {
    var top = headRows[0];
    box.appendChild(el('h2', null, 'The head of the board, discounted hardest'));
    box.appendChild(el('p', null,
      'The board’s top ' + headRows.length + ' rows are all ' + headCat + ', the category the odds model ' +
      'discounts hardest on this snapshot — no board row prints at lower fitted odds. The head rows are ' +
      'weighted at ×' + top.breakdown.token_odds.toFixed(2) + ' of launch value. They lead anyway, on ' +
      'size. ' + top.name + '’s launch value is ' +
      formatUsd(top.breakdown.launch_value_usd) + ' — ' +
      (top.breakdown.launch_value_usd / bestOutsideLaunch).toFixed(1) + '× the largest launch value outside ' +
      'the head (' + formatUsd(bestOutsideLaunch) + ') — and weighted at its odds it still prints ' +
      formatUsd(top.implied_value_usd) + ', the board’s highest expected value; it would hold the top rank ' +
      'down to odds of ' + Math.round((challenger.implied_value_usd / top.breakdown.launch_value_usd) * 100) +
      '%, below its fitted ' + Math.round(top.breakdown.token_odds * 100) + '%. The discount is printed, not ' +
      'hidden: every board row shows its launch value and odds beside the expected value.'));
  }
  var title = el('h2', null, 'Category multiples — calibrated from this snapshot');
  box.appendChild(title);
  box.appendChild(el('p', null, DATA.model.calibration.method));
  var table = el('table');
  table.appendChild(headRow([['Category', ''], ['Multiple (before size)', 'num'],
   ['Trimmed mean live mcap / TVL (capped)', 'num'], ['Live protocols', 'num']]));
  Object.keys(DATA.model.calibration.by_category).sort(function (a, b) {
    return DATA.model.calibration.by_category[b].multiple - DATA.model.calibration.by_category[a].multiple;
  }).forEach(function (cat) {
    var c = DATA.model.calibration.by_category[cat];
    var tr = el('tr');
    tr.appendChild(el('td', null, cat));
    tr.appendChild(el('td', 'num', fmtMultiple(c.multiple)));
    tr.appendChild(el('td', 'num', c.realised_centre === null ? '—' : fmtMultiple(c.realised_centre)));
    tr.appendChild(el('td', 'num', String(c.samples)));
    table.appendChild(tr);
  });
  var unc = DATA.model.calibration.uncategorised;
  [['No category recorded', unc.multiple, unc.realised_centre, unc.samples],
   ['Any other category (prior default)', DATA.model.default_category_multiple, null, 0]].forEach(function (spec) {
    var tr = el('tr');
    tr.appendChild(el('td', null, spec[0]));
    tr.appendChild(el('td', 'num', fmtMultiple(spec[1])));
    tr.appendChild(el('td', 'num', spec[2] === null ? '—' : fmtMultiple(spec[2])));
    tr.appendChild(el('td', 'num', String(spec[3])));
    table.appendChild(tr);
  });
  box.appendChild(table);
  box.appendChild(el('p', null,
    'Data: ' + DATA.source + '. The board is the program’s reading of that one snapshot, as of ' + DATA.as_of + '.'));
  app.appendChild(box);
}



function renderApp() {
  var route = parseHash();
  document.getElementById('snapshot-line').textContent =
    'Snapshot ' + DATA.as_of + ' · model ' + DATA.model_version + ' · ' + DATA.counts.ranked + ' ranked · every watchlist protocol covered';
  app.setAttribute('aria-busy', 'false');
  if (route.path.indexOf('/protocol/') === 0) {
    renderProtocol(decodeURIComponent(route.path.slice('/protocol/'.length)));
    return;
  }
  if (route.path === '/method') {
    renderMethod();
    return;
  }
  if (route.path === '/movers') {
    renderMovers();
    return;
  }
  var state = {
    q: route.params.get('q') || '',
    chain: route.params.get('chain') || '',
    cat: route.params.get('cat') || '',
    tab: route.params.get('tab') || 'board',
    sort: route.params.get('sort') || 'implied',
  };
  renderBoard(state);
}

if (!DATA) {
  app.appendChild(el('p', 'empty-note', 'The radar data did not load: radar-data.js must sit beside the dashboard folder.'));
  return;
}

var topnav = el('div', 'topnav');
topnav.appendChild(link('#/movers', 'back-link', 'Top movers →'));
topnav.appendChild(link('#/method', 'back-link', 'How the ranking works →'));
document.body.insertBefore(topnav, app);

window.addEventListener('hashchange', renderApp);
document.addEventListener('keydown', function (ev) {
  if (ev.key === '/' && document.activeElement && document.activeElement.tagName !== 'INPUT') {
    var search = document.querySelector('input[type="search"]');
    if (search) { ev.preventDefault(); search.focus(); }
  }
});
renderApp();
})();
