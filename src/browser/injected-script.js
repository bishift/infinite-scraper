
(function () {
  if (window.__scraperRecorderAttached__) return;
  window.__scraperRecorderAttached__ = true;
  console.log('[scraper] Injected script loaded, readyState:', document.readyState);

  // ── CSS Selector generation ────────────────────────────────────────────────
  function buildSelector(el) {
    if (!el || el === document.body) return 'body';

    // Prefer stable, unique attributes
    if (el.id) return '#' + CSS.escape(el.id);

    // data-testid or other test hooks
    for (const attr of ['data-testid', 'data-id', 'data-cy', 'data-qa']) {
      const val = el.getAttribute(attr);
      if (val) return el.tagName.toLowerCase() + '[' + attr + '="' + CSS.escape(val) + '"]';
    }

    // name attribute (reliable for form fields)
    if (el.name) return el.tagName.toLowerCase() + '[name="' + CSS.escape(el.name) + '"]';

    // aria-label attribute
    const ariaLabel = el.getAttribute('aria-label');
    if (ariaLabel) return el.tagName.toLowerCase() + '[aria-label="' + CSS.escape(ariaLabel) + '"]';

    // Build a path-based selector (nth-child)
    const parts = [];
    let node = el;
    while (node && node !== document.body) {
      const tag = node.tagName.toLowerCase();
      const idx = Array.from(node.parentNode ? node.parentNode.children : [])
        .filter(c => c.tagName === node.tagName)
        .indexOf(node);
      parts.unshift(idx > 0 ? tag + ':nth-of-type(' + (idx + 1) + ')' : tag);
      node = node.parentElement;
    }
    return parts.length ? parts.join(' > ') : el.tagName.toLowerCase();
  }

  // ── Label resolution (ARIA accname spec) ──────────────────────────────────
  function getLabel(el) {
    // 1. aria-labelledby
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const text = labelledBy.split(' ')
        .map(id => { const e = document.getElementById(id); return e ? e.textContent.trim() : ''; })
        .filter(Boolean)
        .join(' ');
      if (text) return text;
    }

    // 2. aria-label
    const ariaLabel = el.getAttribute('aria-label');
    if (ariaLabel && ariaLabel.trim()) return ariaLabel.trim();

    // 3. Explicit <label for="id">
    if (el.id) {
      const label = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (label) {
        const text = label.textContent.trim();
        if (text) return text;
      }
    }

    // 4. Wrapping <label>
    const wrapping = el.closest('label');
    if (wrapping) {
      const clone = wrapping.cloneNode(true);
      clone.querySelectorAll('input, textarea, select').forEach(n => n.remove());
      const text = clone.textContent.trim();
      if (text) return text;
    }

    // 5. title attribute
    const title = el.getAttribute('title');
    if (title && title.trim()) return title.trim();

    // 6. placeholder (last resort)
    const placeholder = el.getAttribute('placeholder');
    if (placeholder && placeholder.trim()) return placeholder.trim();

    return null;
  }

  // ── Column header lookup ─────────────────────────────────────────────────
  function getColumnHeader(td) {
    const row = td.parentElement;
    if (!row) return null;
    const cells = Array.from(row.querySelectorAll(':scope > td, :scope > th'));
    const colIdx = cells.indexOf(td);
    if (colIdx < 0) return null;
    const table = td.closest('table');
    if (!table) return null;
    const headerRow = table.querySelector('thead > tr') || table.querySelector('tr');
    if (!headerRow) return null;
    const headers = Array.from(headerRow.querySelectorAll('th, td'));
    const header = headers[colIdx];
    if (!header) return null;
    return (header.textContent || '').trim().replace(/\s+/g, ' ') || null;
  }

  function snakeCase(text) {
    return (text || '')
      .toLowerCase()
      .replace(/[:\*\#\/\\\(\)\[\]\{\}'"!?@&%+=<>]/g, ' ')
      .trim()
      .replace(/\s+/g, '_')
      .replace(/[^a-z0-9_]/g, '')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '') || 'field';
  }

  // ── Determine if a click is meaningful ───────────────────────────────────
  function isClickable(el) {
    const tag = el.tagName.toLowerCase();
    if (['a', 'button'].includes(tag)) return true;
    if (tag === 'input') {
      const t = (el.type || '').toLowerCase();
      return ['submit', 'button', 'radio', 'checkbox', 'reset', 'image'].includes(t);
    }
    if (el.getAttribute('role') === 'button') return true;
    if (el.getAttribute('role') === 'link') return true;
    if (el.getAttribute('role') === 'menuitem') return true;
    if (el.getAttribute('role') === 'option') return true;
    if (el.getAttribute('role') === 'tab') return true;
    if (el.onclick) return true;
    if (el.getAttribute('onclick')) return true;
    // Walk up 3 levels to find a clickable ancestor
    let p = el.parentElement;
    for (let i = 0; i < 3 && p; i++, p = p.parentElement) {
      const pt = p.tagName.toLowerCase();
      if (['a', 'button'].includes(pt)) return true;
      if (p.getAttribute('role') === 'button') return true;
    }
    return false;
  }

  // ── Extract mode ──────────────────────────────────────────────────────────
  let extractMode = false;
  let extractHighlighted = null;

  // ── Table row capture state ───────────────────────────────────────────────
  // tableCapture = null | { mode: 'idle'|'capturing-match'|'capturing-extract', tableSelector: null|string, match: [], extract: [] }
  let tableCapture = null;

  function renderTableSubPanel() {
    const panel = document.getElementById('__scraper_table_panel__');
    if (!panel || !tableCapture) return;

    const mode = tableCapture.mode;
    const isExtractRow = (mode === 'idle' || mode === 'capturing-match' || mode === 'capturing-extract');
    const isClickRow = (mode === 'clicking-row');
    const isFullTable = (mode === 'extracting-table');

    let html = '<div style="font-size:11px;color:#9ca3af;font-weight:600;margin-bottom:8px;letter-spacing:.5px">\u{1F4CB} TABLE</div>';

    // ── Three-mode toggle ────────────────────────────────────────────────
    html += '<div style="display:flex;gap:4px;margin-bottom:10px">';
    html += '<button id="__scraper_mode_extract_row__" style="flex:1;padding:4px 6px;border:1px solid ' + (isExtractRow ? '#34d399' : '#374151') + ';background:' + (isExtractRow ? '#064e3b' : 'none') + ';color:' + (isExtractRow ? '#34d399' : '#9ca3af') + ';border-radius:4px;font-size:11px;font-weight:600;cursor:pointer">\u{1F4CB} Extract row</button>';
    html += '<button id="__scraper_mode_click_row__" style="flex:1;padding:4px 6px;border:1px solid ' + (isClickRow ? '#f59e0b' : '#374151') + ';background:' + (isClickRow ? '#451a03' : 'none') + ';color:' + (isClickRow ? '#f59e0b' : '#9ca3af') + ';border-radius:4px;font-size:11px;font-weight:600;cursor:pointer">\u{1F5B1}\uFE0F Click row</button>';
    html += '<button id="__scraper_mode_full_table__" style="flex:1;padding:4px 6px;border:1px solid ' + (isFullTable ? '#60a5fa' : '#374151') + ';background:' + (isFullTable ? '#172554' : 'none') + ';color:' + (isFullTable ? '#60a5fa' : '#9ca3af') + ';border-radius:4px;font-size:11px;font-weight:600;cursor:pointer">\u{1F4CA} Full table</button>';
    html += '</div>';

    if (isExtractRow) {
      // ── Match criteria ───────────────────────────────────────────────
      const isCapturingMatch = mode === 'capturing-match';
      html += '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">';
      html += '<span style="color:#9ca3af;font-size:11px">Match criteria</span>';
      html += '<button id="__scraper_add_match__" style="padding:2px 8px;border:1px solid #6c63ff;background:none;color:#6c63ff;border-radius:4px;font-size:11px;cursor:pointer">';
      html += isCapturingMatch ? '\u23F3 click a cell\u2026' : '\u2295 Add';
      html += '</button></div>';
      html += '<div style="min-height:16px;margin-bottom:8px;display:flex;flex-direction:column;gap:3px">';
      if (tableCapture.match.length === 0) {
        html += '<span style="color:#6b7280;font-size:11px">\u2014 none \u2014</span>';
      } else {
        tableCapture.match.forEach(function (m, i) {
          html += '<div style="display:flex;align-items:center;gap:6px">';
          html += '<span style="color:#e5e7eb;font-size:11px">' + m.column + ' = <code style="color:#a78bfa">' + m.value + '</code></span>';
          html += '<button data-remove-match="' + i + '" style="margin-left:auto;background:none;border:none;color:#f87171;cursor:pointer;font-size:13px;padding:0;line-height:1">\u2717</button>';
          html += '</div>';
        });
      }
      html += '</div>';

      // ── Extract columns ──────────────────────────────────────────────
      html += '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">';
      html += '<span style="color:#9ca3af;font-size:11px">Extract columns</span>';
      html += '<button id="__scraper_add_extract__" style="padding:2px 8px;border:1px solid #34d399;background:none;color:#34d399;border-radius:4px;font-size:11px;cursor:pointer">';
      html += mode === 'capturing-extract' ? '\u23F3 click a cell\u2026' : '\u2295 Add';
      html += '</button></div>';
      html += '<div style="min-height:16px;margin-bottom:10px;display:flex;flex-direction:column;gap:3px">';
      if (tableCapture.extract.length === 0) {
        html += '<span style="color:#6b7280;font-size:11px">\u2014 none \u2014</span>';
      } else {
        tableCapture.extract.forEach(function (ext, i) {
          html += '<div style="display:flex;align-items:center;gap:6px">';
          html += '<span style="color:#e5e7eb;font-size:11px">' + ext.column + ' \u2192 <code style="color:#34d399">' + ext.resultKey + '</code></span>';
          html += '<button data-remove-extract="' + i + '" style="margin-left:auto;background:none;border:none;color:#f87171;cursor:pointer;font-size:13px;padding:0;line-height:1">\u2717</button>';
          html += '</div>';
        });
      }
      html += '</div>';

      // ── Footer ───────────────────────────────────────────────────────
      html += '<div style="display:flex;gap:6px;justify-content:flex-end;border-top:1px solid #2e3147;padding-top:8px">';
      html += '<button id="__scraper_table_cancel__" style="padding:4px 10px;border:1px solid #4b5563;background:none;color:#9ca3af;border-radius:4px;font-size:11px;cursor:pointer">\u2717 Cancel</button>';
      html += '<button id="__scraper_table_save__" style="padding:4px 10px;border:none;background:#34d399;color:#000;border-radius:4px;font-size:11px;font-weight:600;cursor:pointer">\u2705 Save step</button>';
      html += '</div>';

    } else if (isClickRow) {
      // ── Click Row: simple single-click instructions ──────────────────
      html += '<div style="padding:8px 0;text-align:center">';
      html += '<div style="font-size:24px;margin-bottom:8px">\u{1F449}</div>';
      html += '<div style="color:#e5e7eb;font-size:12px;margin-bottom:6px">Click the cell that <b style="color:#f59e0b">identifies the row</b></div>';
      html += '<div style="color:#6b7280;font-size:10px">The column becomes the match criterion.<br>The click will go through \u2014 navigation occurs normally.</div>';
      html += '</div>';
      html += '<div style="display:flex;justify-content:flex-end;border-top:1px solid #2e3147;padding-top:8px">';
      html += '<button id="__scraper_table_cancel__" style="padding:4px 10px;border:1px solid #4b5563;background:none;color:#9ca3af;border-radius:4px;font-size:11px;cursor:pointer">\u2717 Cancel</button>';
      html += '</div>';

    } else if (isFullTable) {
      // ── Full Table: simple single-click instructions ─────────────────
      html += '<div style="padding:8px 0;text-align:center">';
      html += '<div style="font-size:24px;margin-bottom:8px">\u{1F4CA}</div>';
      html += '<div style="color:#e5e7eb;font-size:12px;margin-bottom:6px">Click any cell in the table to <b style="color:#60a5fa">capture all rows</b></div>';
      html += '<div style="color:#6b7280;font-size:10px">All columns and rows will be extracted<br>into an array of objects.</div>';
      html += '</div>';
      html += '<div style="display:flex;justify-content:flex-end;border-top:1px solid #2e3147;padding-top:8px">';
      html += '<button id="__scraper_table_cancel__" style="padding:4px 10px;border:1px solid #4b5563;background:none;color:#9ca3af;border-radius:4px;font-size:11px;cursor:pointer">\u2717 Cancel</button>';
      html += '</div>';
    }

    panel.innerHTML = html;

    // ── Mode toggle handlers ─────────────────────────────────────────────
    document.getElementById('__scraper_mode_extract_row__').addEventListener('click', function (e) {
      e.stopPropagation();
      if (!isExtractRow) { tableCapture.mode = 'idle'; renderTableSubPanel(); }
    });
    document.getElementById('__scraper_mode_click_row__').addEventListener('click', function (e) {
      e.stopPropagation();
      if (!isClickRow) { tableCapture.mode = 'clicking-row'; renderTableSubPanel(); }
    });
    document.getElementById('__scraper_mode_full_table__').addEventListener('click', function (e) {
      e.stopPropagation();
      if (!isFullTable) { tableCapture.mode = 'extracting-table'; renderTableSubPanel(); }
    });

    // ── Cancel button (present in all modes) ─────────────────────────────
    document.getElementById('__scraper_table_cancel__').addEventListener('click', function (e) {
      e.stopPropagation();
      tableCapture = null;
      panel.style.display = 'none';
      const tableBtn = document.getElementById('__scraper_table_btn__');
      if (tableBtn) { tableBtn.style.background = '#374151'; tableBtn.style.color = '#e5e7eb'; }
    });

    // ── Extract-row mode handlers ────────────────────────────────────────
    if (isExtractRow) {
      document.getElementById('__scraper_add_match__').addEventListener('click', function (e) {
        e.stopPropagation();
        tableCapture.mode = (mode === 'capturing-match') ? 'idle' : 'capturing-match';
        renderTableSubPanel();
      });
      document.getElementById('__scraper_add_extract__').addEventListener('click', function (e) {
        e.stopPropagation();
        tableCapture.mode = (mode === 'capturing-extract') ? 'idle' : 'capturing-extract';
        renderTableSubPanel();
      });

      document.getElementById('__scraper_table_save__').addEventListener('click', function (e) {
        e.stopPropagation();
        if (tableCapture.extract.length === 0) return;
        window.__scraperCapture__({
          type: 'extractTableRow',
          url: window.location.href,
          tag: 'table',
          id: null,
          name: null,
          selector: tableCapture.tableSelector || '',
          value: null,
          label: null,
          timestamp: Date.now(),
          tableData: {
            mode: 'extract',
            tableSelector: tableCapture.tableSelector || '',
            match: tableCapture.match.slice(),
            extract: tableCapture.extract.slice(),
          },
        });
        tableCapture = null;
        panel.style.display = 'none';
        const tableBtn = document.getElementById('__scraper_table_btn__');
        if (tableBtn) { tableBtn.style.background = '#374151'; tableBtn.style.color = '#e5e7eb'; }
        const tb = document.getElementById('__scraper_toolbar__');
        if (tb) { tb.style.border = '1px solid #34d399'; setTimeout(function () { tb.style.border = '1px solid #2e3147'; }, 1000); }
      });

      panel.querySelectorAll('[data-remove-match]').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          tableCapture.match.splice(parseInt(btn.getAttribute('data-remove-match')), 1);
          renderTableSubPanel();
        });
      });
      panel.querySelectorAll('[data-remove-extract]').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          tableCapture.extract.splice(parseInt(btn.getAttribute('data-remove-extract')), 1);
          renderTableSubPanel();
        });
      });
    }
  }

  // (RD-0597) the same pick mode serves two purposes: read a value (extract) or mark what must be true at the end (expect)
  let extractKind = 'extract';
  function setExtractMode(active, kind) {
    extractMode = active;
    extractKind = active ? (kind || 'extract') : 'extract';
    const expectBtn = document.getElementById('__scraper_expect_btn__');
    if (expectBtn) {
      const on = active && extractKind === 'expect';
      expectBtn.textContent = on ? '✔ Click what must be true…' : '✔ Expect';
      expectBtn.style.background = on ? '#f59e0b' : '#065f46';
      expectBtn.style.color = on ? '#000' : '#d1fae5';
    }
    if (active && tableCapture) {
      // cancel table capture if switching to single-value extract
      tableCapture = null;
      const panel = document.getElementById('__scraper_table_panel__');
      if (panel) panel.style.display = 'none';
      const tableBtn = document.getElementById('__scraper_table_btn__');
      if (tableBtn) { tableBtn.style.background = '#374151'; tableBtn.style.color = '#e5e7eb'; }
    }
    const btn = document.getElementById('__scraper_capture_btn__');
    if (!btn) return;
    if (active) {
      const lit = extractKind === 'extract';
      btn.textContent = lit ? '🎯 Click any element…' : '🎯 Capture value';
      btn.style.background = lit ? '#f59e0b' : '#6c63ff';
      btn.style.color = lit ? '#000' : '#fff';
      document.body.style.cursor = 'crosshair';
    } else {
      btn.textContent = '🎯 Capture value';
      btn.style.background = '#6c63ff';
      btn.style.color = '#fff';
      document.body.style.cursor = '';
      if (extractHighlighted) {
        extractHighlighted.style.outline = '';
        extractHighlighted = null;
      }
    }
  }

  // ── Inject floating toolbar ───────────────────────────────────────────────
  function injectToolbar() {
    if (document.getElementById('__scraper_toolbar__')) return;
    if (!document.body) {
      console.warn('[scraper] No document.body yet, retrying in 100ms');
      setTimeout(injectToolbar, 100);
      return;
    }
    // Skip frameset containers — they have no visible area to show the toolbar
    if (document.querySelector('frameset')) {
      console.log('[scraper] Skipping frameset container:', document.location.href);
      return;
    }
    console.log('[scraper] Injecting toolbar into', document.location.href);

    const toolbar = document.createElement('div');
    toolbar.id = '__scraper_toolbar__';
    toolbar.style.cssText = [
      'position:fixed', 'bottom:20px', 'right:20px', 'z-index:2147483647',
      'display:flex', 'align-items:center', 'gap:8px',
      'background:#1a1d27', 'border:1px solid #2e3147',
      'border-radius:10px', 'padding:8px 12px',
      'font-family:system-ui,sans-serif', 'font-size:12px',
      'box-shadow:0 4px 24px rgba(0,0,0,.5)',
      'user-select:none',
    ].join(';');

    const label = document.createElement('span');
    label.textContent = '⏺ Recording';
    label.style.cssText = 'color:#f87171;font-weight:600;letter-spacing:.3px';

    const btn = document.createElement('button');
    btn.id = '__scraper_capture_btn__';
    btn.textContent = '🎯 Capture value';
    btn.style.cssText = [
      'padding:5px 12px', 'border:none', 'border-radius:6px',
      'background:#6c63ff', 'color:#fff', 'font-size:12px',
      'font-weight:600', 'cursor:pointer', 'transition:opacity .15s',
    ].join(';');
    btn.title = 'Click this, then click any element on the page to add an extract step';

    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      setExtractMode(!(extractMode && extractKind === 'extract'), 'extract');
    });

    // (RD-0597) mark what must be true at the end of the scenario: click this, then the text or element on the page
    const expectBtn = document.createElement('button');
    expectBtn.id = '__scraper_expect_btn__';
    expectBtn.textContent = '✔ Expect';
    expectBtn.style.cssText = [
      'padding:5px 12px', 'border:none', 'border-radius:6px',
      'background:#065f46', 'color:#d1fae5', 'font-size:12px',
      'font-weight:600', 'cursor:pointer', 'transition:opacity .15s',
    ].join(';');
    expectBtn.title = 'Mark what must be true at the end: click this, then the text or element that must be there';
    expectBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      setExtractMode(!(extractMode && extractKind === 'expect'), 'expect');
    });

    const stopBtn = document.createElement('button');
    stopBtn.id = '__scraper_stop_btn__';
    stopBtn.textContent = '⏹ Stop';
    stopBtn.style.cssText = [
      'padding:5px 12px', 'border:none', 'border-radius:6px',
      'background:#374151', 'color:#f87171', 'font-size:12px',
      'font-weight:600', 'cursor:pointer', 'transition:opacity .15s',
    ].join(';');
    stopBtn.title = 'Stop recording (a macro is saved at once; a scenario goes to its review in Eagle Eye)';

    stopBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      stopBtn.textContent = '✅ Stopped';
      stopBtn.style.background = '#064e3b';
      stopBtn.style.color = '#34d399';
      stopBtn.disabled = true;
      window.__scraperCapture__({
        type: 'stop',
        url: window.location.href,
        tag: '',
        id: null,
        name: null,
        selector: '',
        value: null,
        label: null,
        timestamp: Date.now(),
      });
    });

    const tableBtn = document.createElement('button');
    tableBtn.id = '__scraper_table_btn__';
    tableBtn.textContent = '\u{1F4CB} Table';
    tableBtn.style.cssText = [
      'padding:5px 12px', 'border:none', 'border-radius:6px',
      'background:#374151', 'color:#e5e7eb', 'font-size:12px',
      'font-weight:600', 'cursor:pointer', 'transition:opacity .15s',
    ].join(';');
    tableBtn.title = 'Table operations: extract row, click row, or capture full table';
    tableBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      const panel = document.getElementById('__scraper_table_panel__');
      if (!panel) return;
      if (tableCapture) {
        tableCapture = null;
        panel.style.display = 'none';
        tableBtn.style.background = '#374151';
        tableBtn.style.color = '#e5e7eb';
      } else {
        setExtractMode(false); // cancel single-value extract if active
        tableCapture = { mode: 'idle', tableSelector: null, match: [], extract: [], clickColumn: null };
        panel.style.display = 'block';
        tableBtn.style.background = '#6c63ff';
        tableBtn.style.color = '#fff';
        renderTableSubPanel();
      }
    });

    const tablePanel = document.createElement('div');
    tablePanel.id = '__scraper_table_panel__';
    tablePanel.style.cssText = [
      'display:none', 'position:fixed', 'bottom:75px', 'right:20px', 'z-index:2147483647',
      'background:#1a1d27', 'border:1px solid #6c63ff', 'border-radius:10px', 'padding:12px',
      'font-family:system-ui,sans-serif', 'font-size:12px', 'min-width:290px', 'color:#e5e7eb',
      'box-shadow:0 4px 24px rgba(0,0,0,.5)',
    ].join(';');

    // Pause (RD-0581) : rien n'est enregistré tant qu'elle dure (résolution d'un CAPTCHA) ; le même bouton reprend.
    const pauseBtn = document.createElement('button');
    pauseBtn.id = '__scraper_pause_btn__';
    pauseBtn.style.cssText = [
      'padding:5px 12px', 'border:none', 'border-radius:6px',
      'background:#374151', 'color:#fbbf24', 'font-size:12px',
      'font-weight:600', 'cursor:pointer', 'transition:opacity .15s',
    ].join(';');
    function majPause(enPause) {
      pauseBtn.textContent = enPause ? '▶ Resume recording' : '⏸ Pause';
      pauseBtn.title = enPause
        ? 'Recording is paused: nothing you do is saved. Click to resume recording.'
        : 'Pause recording, for example to solve a CAPTCHA: nothing done while paused is saved in the macro';
      label.textContent = enPause ? '⏸ PAUSED — nothing is recorded' : '⏺ Recording';
      label.style.color = enPause ? '#fbbf24' : '#f87171';
      toolbar.style.border = enPause ? '2px solid #fbbf24' : '1px solid #2e3147';
    }
    window.__scraperMajPause__ = majPause;
    majPause(false);
    pauseBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      window.__scraperCapture__({
        type: 'pause', url: window.location.href, tag: '', id: null, name: null,
        selector: '', value: null, label: null, timestamp: Date.now(),
      }).then(function (etat) { if (etat) majPause(!!etat.enPause); });
    });
    // Une nouvelle page (après un CAPTCHA, par exemple) retrouve l'état courant, pause comprise
    window.__scraperCapture__({
      type: 'etat', url: window.location.href, tag: '', id: null, name: null,
      selector: '', value: null, label: null, timestamp: Date.now(),
    }).then(function (etat) { if (etat) majPause(!!etat.enPause); });

    toolbar.appendChild(label);
    toolbar.appendChild(pauseBtn);
    toolbar.appendChild(btn);
    toolbar.appendChild(expectBtn);
    toolbar.appendChild(tableBtn);
    toolbar.appendChild(stopBtn);
    document.body.appendChild(toolbar);
    document.body.appendChild(tablePanel);
  }

  // Inject toolbar once DOM is ready, and re-inject after navigation
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', injectToolbar);
  } else {
    injectToolbar();
  }

  // ── Hover highlight in extract mode ──────────────────────────────────────
  document.addEventListener('mouseover', function (e) {
    if (!extractMode) return;
    const el = e.target;
    if (!el || !el.tagName) return;
    if (el.id === '__scraper_toolbar__' || el.closest('#__scraper_toolbar__')) return;
    if (extractHighlighted && extractHighlighted !== el) {
      extractHighlighted.style.outline = '';
    }
    el.style.outline = '2px solid #6c63ff';
    extractHighlighted = el;
  }, true);

  document.addEventListener('mouseout', function (e) {
    if (!extractMode) return;
    const el = e.target;
    if (el && el === extractHighlighted) {
      el.style.outline = '';
      extractHighlighted = null;
    }
  }, true);

  // ── Debounce map for fill events (selector -> timeout id) ─────────────────
  const fillDebounce = new Map();

  // ── Capture function ──────────────────────────────────────────────────────
  function capture(type, el, override) {
    const tag = el.tagName.toLowerCase();
    const selector = buildSelector(el);
    // (RD-0597) a value read on the page is named by its label or the nearest heading, never by its CSS path
    const lu = type === 'extract' || type === 'expect';
    const label = getLabel(el) || (lu && window.__scraperNomValeur__ ? window.__scraperNomValeur__(el) : null);
    // (RD-0597) a password is never recorded: the step says "type the password" and the replay asks for it
    const secret = tag === 'input' && (el.type || '').toLowerCase() === 'password';
    const value = secret ? null : override !== undefined ? override
      : el.value !== undefined ? el.value
        : el.textContent
          ? el.textContent.trim()
          : null;

    const text = ((el.innerText || el.textContent || '').trim().slice(0, 200)) || null;
    // (RD-0597) the target by role and label, as Playwright codegen names it; the CSS path stays as the fallback
    let cible;
    try { cible = window.__scraperCible__ ? window.__scraperCible__(el) : undefined; } catch (err) { cible = undefined; }
    window.__scraperCapture__({
      type,
      url: window.location.href,
      tag,
      id: el.id || null,
      name: el.name || null,
      selector,
      value: value,
      label,
      text,
      cible,
      secret: secret || undefined,
      timestamp: Date.now(),
    });
  }

  // ── Event listeners ───────────────────────────────────────────────────────

  // Fill (text inputs, textareas) — debounced 500ms after last keystroke
  document.addEventListener('input', function (e) {
    const el = e.target;
    const tag = el.tagName ? el.tagName.toLowerCase() : '';
    if (!['input', 'textarea'].includes(tag)) return;
    const type = (el.type || '').toLowerCase();
    if (['checkbox', 'radio', 'submit', 'button', 'file', 'image', 'reset'].includes(type)) return;
    if (el.closest('#__scraper_toolbar__, #__scraper_table_panel__')) return;

    const selector = buildSelector(el);
    if (fillDebounce.has(selector)) clearTimeout(fillDebounce.get(selector));
    fillDebounce.set(selector, setTimeout(() => {
      fillDebounce.delete(selector);
      capture('fill', el);
    }, 500));
  }, true);

  // Select (dropdowns)
  document.addEventListener('change', function (e) {
    const el = e.target;
    if (!el.tagName) return;
    const tag = el.tagName.toLowerCase();
    const inputType = (el.type || '').toLowerCase();

    if (tag === 'select') {
      capture('select', el);
    } else if (tag === 'input' && inputType === 'checkbox') {
      capture(el.checked ? 'check' : 'uncheck', el);
    } else if (tag === 'input' && inputType === 'radio') {
      capture('check', el);
    }
  }, true);

  // Keyboard Enter on form fields — submit-like keys
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== 'NumpadEnter') return;
    const el = e.target;
    if (!el || !el.tagName) return;
    const tag = el.tagName.toLowerCase();
    // Only capture Enter on text inputs and textareas (not buttons, selects etc.)
    if (!['input', 'textarea'].includes(tag)) return;
    const inputType = (el.type || '').toLowerCase();
    if (['checkbox', 'radio', 'submit', 'button', 'file', 'image', 'reset'].includes(inputType)) return;

    capture('keypress', el, 'Enter');
  }, true);

  // Click (buttons, links, etc.) AND extract mode intercept
  document.addEventListener('click', function (e) {
    const el = e.target;
    if (!el || !el.tagName) return;

    // Ignore clicks on the toolbar and table panel
    if (el.id === '__scraper_toolbar__' || el.closest('#__scraper_toolbar__')) return;
    if (el.closest('#__scraper_table_panel__')) return;

    // ── Click row: single-click capture — NO preventDefault ─────────────────
    if (tableCapture && tableCapture.mode === 'clicking-row') {
      const td = el.closest('td, th');
      if (td) {
        td.style.outline = '3px solid #f59e0b';
        setTimeout(function () { td.style.outline = ''; }, 800);
        const col = getColumnHeader(td);
        const table = td.closest('table');
        if (col !== null && table) {
          const tableSelector = tableCapture.tableSelector || buildSelector(table);
          const paramName = snakeCase(col);
          window.__scraperCapture__({
            type: 'extractTableRow',
            url: window.location.href,
            tag: 'table',
            id: null,
            name: null,
            selector: tableSelector,
            value: null,
            label: null,
            timestamp: Date.now(),
            tableData: {
              mode: 'click',
              tableSelector: tableSelector,
              match: [{ column: col, value: '{{' + paramName + '}}' }],
              extract: [],
              clickColumn: col,
            },
          });
        }
        // Close panel
        tableCapture = null;
        const panel = document.getElementById('__scraper_table_panel__');
        if (panel) panel.style.display = 'none';
        const tableBtn = document.getElementById('__scraper_table_btn__');
        if (tableBtn) { tableBtn.style.background = '#374151'; tableBtn.style.color = '#e5e7eb'; }
        const tb = document.getElementById('__scraper_toolbar__');
        if (tb) { tb.style.border = '1px solid #34d399'; setTimeout(function () { tb.style.border = '1px solid #2e3147'; }, 1000); }
      }
      // DO NOT return — let the click propagate naturally for navigation
      return;
    }

    // ── Full table: single-click capture ─────────────────────────────────────
    if (tableCapture && tableCapture.mode === 'extracting-table') {
      const td = el.closest('td, th');
      if (td) {
        e.preventDefault();
        e.stopPropagation();
        const table = td.closest('table');
        if (table) {
          const tableSelector = buildSelector(table);
          const resultKey = table.id ? snakeCase(table.id) : 'table_data';
          table.style.outline = '3px solid #60a5fa';
          setTimeout(function () { table.style.outline = ''; }, 1000);
          window.__scraperCapture__({
            type: 'extractTable',
            url: window.location.href,
            tag: 'table',
            id: null,
            name: null,
            selector: tableSelector,
            value: null,
            label: null,
            timestamp: Date.now(),
            tableData: {
              mode: 'extractAll',
              tableSelector: tableSelector,
              match: [],
              extract: [],
              resultKey: resultKey,
            },
          });
        }
        // Close panel
        tableCapture = null;
        const panel = document.getElementById('__scraper_table_panel__');
        if (panel) panel.style.display = 'none';
        const tableBtn = document.getElementById('__scraper_table_btn__');
        if (tableBtn) { tableBtn.style.background = '#374151'; tableBtn.style.color = '#e5e7eb'; }
        const tb = document.getElementById('__scraper_toolbar__');
        if (tb) { tb.style.border = '1px solid #34d399'; setTimeout(function () { tb.style.border = '1px solid #2e3147'; }, 1000); }
      }
      return;
    }

    // ── Extract-row capture: intercept cell click (preventDefault) ────────────
    if (tableCapture && (tableCapture.mode === 'capturing-match' || tableCapture.mode === 'capturing-extract')) {
      const td = el.closest('td, th');
      if (td) {
        e.preventDefault();
        e.stopPropagation();
        td.style.outline = '3px solid #f59e0b';
        setTimeout(function () { td.style.outline = ''; }, 800);
        const col = getColumnHeader(td);
        const table = td.closest('table');
        if (col !== null && table) {
          if (!tableCapture.tableSelector) {
            tableCapture.tableSelector = buildSelector(table);
          }
          if (tableCapture.mode === 'capturing-match') {
            const paramName = snakeCase(col);
            tableCapture.match.push({ column: col, value: '{{' + paramName + '}}' });
            tableCapture.mode = 'idle';
          } else if (tableCapture.mode === 'capturing-extract') {
            const resultKey = snakeCase(col);
            tableCapture.extract.push({ column: col, resultKey: resultKey });
            tableCapture.mode = 'idle';
          }
        }
        renderTableSubPanel();
        return;
      }
      // Clicked outside a table cell — keep mode active, let user retry
      return;
    }

    // ── Extract mode: capture any clicked element as extract target ──────────
    if (extractMode) {
      e.preventDefault();
      e.stopPropagation();
      if (extractHighlighted) {
        extractHighlighted.style.outline = '';
        extractHighlighted = null;
      }
      // Flash green to confirm
      el.style.outline = '3px solid #34d399';
      setTimeout(() => { el.style.outline = ''; }, 800);
      capture(extractKind, el);
      setExtractMode(false);
      return;
    }

    // ── Normal click recording ────────────────────────────────────────────────
    if (!isClickable(el)) return;

    const tag = el.tagName.toLowerCase();
    const inputType = (el.type || '').toLowerCase();
    // Skip checkbox/radio — handled by change event
    if (tag === 'input' && ['checkbox', 'radio'].includes(inputType)) return;

    capture('click', el);
  }, true);

})();
