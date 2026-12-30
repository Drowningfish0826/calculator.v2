/* ============================================================================
 * app.js — 介面控制、狀態管理與事件綁定
 * ==========================================================================*/
(function (global) {
  'use strict';

  var LPC = global.LPC;
  var modelLib = LPC.model;
  var views = LPC.views;
  var solver = LPC.solver;

  var STORAGE_MODEL = 'lpc.model.v1';
  var STORAGE_THEME = 'lpc.theme.v1';
  var DEBOUNCE_MS = 140;

  /* --------------------------------------------------------------------- */
  /* 小工具                                                                */
  /* --------------------------------------------------------------------- */

  function qs(selector, root) {
    return (root || document).querySelector(selector);
  }

  function qsa(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }

  function escapeHTML(text) {
    return modelLib.escapeHTML(text);
  }

  function debounce(fn, wait) {
    var timer = null;
    return function () {
      var args = arguments;
      var context = this;
      clearTimeout(timer);
      timer = setTimeout(function () {
        fn.apply(context, args);
      }, wait);
    };
  }

  function toast(message, kind) {
    var stack = qs('#toast-stack');
    if (!stack) {
      return;
    }
    /* 一次只顯示一則通知：新的取代舊的，避免角落疊成一排 */
    while (stack.firstChild) {
      stack.removeChild(stack.firstChild);
    }
    var node = document.createElement('div');
    node.className = 'toast' + (kind === 'error' ? ' is-error' : '');
    node.textContent = message;
    stack.appendChild(node);
    setTimeout(function () {
      node.remove();
    }, 2600);
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    var area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand('copy');
    } catch (error) {
      /* 忽略：瀏覽器不支援時由上層提示 */
    }
    area.remove();
    return Promise.resolve();
  }

  function download(filename, content, mime) {
    var blob = new Blob([content], { type: mime || 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
  }

  /* --------------------------------------------------------------------- */
  /* 狀態                                                                  */
  /* --------------------------------------------------------------------- */

  var state = {
    mode: 'model',
    model: null,
    result: null,
    validation: null,
    activeView: 'solution',
    iterationIndex: null,
    isoLevel: null,
    autoSolve: true,
    source: null,
    templateId: null,
    templateDraft: null,
    nlResult: null,
    /* 文字建模的兩種解析結果：規則引擎（離線）與 AI（選用） */
    nlResults: { rules: null, ai: null },
    nlShown: 'rules',
    nlText: '',
    nlAiText: '',
    nlAiError: '',
    nlAiBusy: false,
    /* 文字建模的多輪對話 */
    nlChat: { messages: [], busy: false, nextId: 1 },
    lastSolveMs: 0
  };

  var exampleCount = LPC.examples.length;

  /* --------------------------------------------------------------------- */
  /* 初始化                                                                */
  /* --------------------------------------------------------------------- */

  function init() {
    applyStoredTheme();

    var fromHash = readHashModel();
    var stored = fromHash || readStoredModel();
    state.model = stored || LPC.examples[1].build();
    /* 分享連結直接看模型；否則回到上次用的分頁，第一次打開則從最簡單的「貼上題目」開始 */
    var savedMode = null;
    try {
      savedMode = localStorage.getItem('lpc.mode');
    } catch (error) {
      savedMode = null;
    }
    var knownModes = ['text', 'model', 'library', 'goal', 'network'];
    state.mode = fromHash ? 'model' : knownModes.indexOf(savedMode) >= 0 ? savedMode : 'text';
    if (fromHash) {
      state.source = { kind: 'link', label: '由分享連結載入的模型' };
    }

    renderInputs();
    renderSourceBanner();
    bindEvents();
    solveNow();
    switchMode(state.mode);
  }

  function readHashModel() {
    var hash = location.hash || '';
    var match = /[#&]m=([A-Za-z0-9\-_]+)/.exec(hash);
    if (!match) {
      return null;
    }
    var decoded = modelLib.decode(match[1]);
    return decoded;
  }

  function readStoredModel() {
    try {
      var raw = localStorage.getItem(STORAGE_MODEL);
      if (!raw) {
        return null;
      }
      var parsed = JSON.parse(raw);
      var restored = modelLib.fromJSON(parsed);
      /* 範本（運輸、指派）的表格資訊只存在本機，不會來自分享連結，照原樣帶回 */
      var meta = parsed && parsed.meta;
      if (restored && meta && (meta.kind === 'transport' || meta.kind === 'assignment') && meta.grid && Array.isArray(meta.grid.rowNames) && Array.isArray(meta.grid.colNames)) {
        restored.meta.kind = meta.kind;
        restored.meta.grid = meta.grid;
      }
      return restored;
    } catch (error) {
      return null;
    }
  }

  function persistModel() {
    try {
      localStorage.setItem(STORAGE_MODEL, JSON.stringify(state.model));
    } catch (error) {
      /* 無痕模式等情況忽略 */
    }
  }

  function applyStoredTheme() {
    var stored = null;
    try {
      stored = localStorage.getItem(STORAGE_THEME);
    } catch (error) {
      stored = null;
    }
    if (!stored) {
      var prefersDark = global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)').matches;
      stored = prefersDark ? 'dark' : 'light';
    }
    document.documentElement.setAttribute('data-theme', stored);
  }

  function toggleTheme() {
    var current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', current);
    try {
      localStorage.setItem(STORAGE_THEME, current);
    } catch (error) {
      /* 忽略 */
    }
  }

  /* --------------------------------------------------------------------- */
  /* 左側輸入區                                                            */
  /* --------------------------------------------------------------------- */

  function renderInputs() {
    renderSense();
    renderMetaFields();
    renderVarTable();
    renderObjectiveInputs();
    renderConstraintList();
    renderModelPreview();
    updateVarLabels();
  }

  function renderSense() {
    qsa('[data-sense]').forEach(function (button) {
      var active = button.getAttribute('data-sense') === state.model.sense;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-checked', active ? 'true' : 'false');
    });
  }

  function renderMetaFields() {
    var meta = state.model.meta || {};
    qs('#objective-label').value = meta.objectiveLabel || '';
    qs('#objective-unit').value = meta.objectiveUnit || '';
    qs('#nonneg').checked = state.model.nonNeg !== false;
  }

  function renderVarTable() {
    var body = qs('#var-body');
    body.innerHTML = state.model.varNames
      .map(function (name, index) {
        return (
          '<tr>' +
          '<td>' + (index + 1) + '</td>' +
          '<td><input class="input" type="text" data-var-name="' + index + '" value="' + escapeHTML(name) +
          '" aria-label="第 ' + (index + 1) + ' 個變數的名稱" autocomplete="off"></td>' +
          '<td><input type="checkbox" class="check" data-var-int="' + index + '"' +
          (state.model.integer[index] || state.model.binary[index] ? ' checked' : '') +
          ' aria-label="' + escapeHTML(name) + ' 限制為整數"></td>' +
          '<td><input type="checkbox" class="check" data-var-bin="' + index + '"' +
          (state.model.binary[index] ? ' checked' : '') + ' aria-label="' + escapeHTML(name) + ' 限制為 0 或 1"></td>' +
          '</tr>'
        );
      })
      .join('');
    qs('#var-count').textContent = String(state.model.varNames.length);
    qs('#var-minus').disabled = state.model.varNames.length <= 1;
    qs('#var-plus').disabled = state.model.varNames.length >= modelLib.MAX_MANUAL_VARIABLES;
  }

  function renderObjectiveInputs() {
    var wrap = qs('#objective-inputs');
    wrap.innerHTML = state.model.varNames
      .map(function (name, index) {
        return (
          '<label class="coef-cell">' +
          '<input class="input input-num" type="text" inputmode="decimal" data-obj="' + index +
          '" value="' + escapeHTML(String(state.model.c[index])) + '" aria-label="' + escapeHTML(name) + ' 的目標係數" autocomplete="off">' +
          '<span class="coef-var" data-var-label="' + index + '">' + variableInline(name) + '</span>' +
          '</label>'
        );
      })
      .join('');
  }

  function variableInline(name) {
    var base = escapeHTML(String(name).replace(/[0-9]+$/, ''));
    var digits = /([0-9]+)$/.exec(String(name));
    return base + (digits ? '<sub>' + digits[1] + '</sub>' : '');
  }

  function renderConstraintList() {
    var list = qs('#constraint-list');
    var count = state.model.constraints.length;
    if (!count) {
      list.innerHTML =
        '<div class="callout"><div class="callout-title">還沒有任何限制式</div>' +
        '沒有資源上限或需求下限時，線性規劃通常會得到無界解。點下面的「新增限制式」開始建立模型。</div>';
      return;
    }
    list.innerHTML = state.model.constraints
      .map(function (constraint, rowIndex) {
        var cells = state.model.varNames
          .map(function (name, index) {
            return (
              '<span class="expr-cell">' +
              '<input class="input input-coef" type="text" inputmode="decimal" data-con-coef="' + rowIndex + '-' + index +
              '" value="' + escapeHTML(String(constraint.a[index])) + '" aria-label="第 ' + (rowIndex + 1) + ' 條限制式中 ' +
              escapeHTML(name) + ' 的係數" autocomplete="off">' +
              '<span class="coef-var" data-var-label="' + index + '">' + variableInline(name) + '</span>' +
              '</span>'
            );
          })
          .join('');
        return (
          '<div class="constraint">' +
          '<div class="constraint-head">' +
          '<span class="constraint-index">(' + (rowIndex + 1) + ')</span>' +
          '<input class="input constraint-label" type="text" data-con-label="' + rowIndex + '" value="' +
          escapeHTML(constraint.label || '') + '" placeholder="這條限制式的名稱（例：人力上限）" aria-label="第 ' +
          (rowIndex + 1) + ' 條限制式的名稱" autocomplete="off">' +
          '<button type="button" class="btn btn-icon btn-danger-quiet" data-remove-con="' + rowIndex +
          '" aria-label="刪除第 ' + (rowIndex + 1) + ' 條限制式" title="刪除">✕</button>' +
          '</div>' +
          '<div class="constraint-body">' +
          cells +
          '<select class="select constraint-op" data-con-op="' + rowIndex + '" aria-label="第 ' + (rowIndex + 1) + ' 條限制式的關係符號">' +
          '<option value="<="' + (constraint.op === '<=' ? ' selected' : '') + '>≤</option>' +
          '<option value="="' + (constraint.op === '=' ? ' selected' : '') + '>=</option>' +
          '<option value=">="' + (constraint.op === '>=' ? ' selected' : '') + '>≥</option>' +
          '</select>' +
          '<input class="input input-num constraint-rhs" type="text" inputmode="decimal" data-con-rhs="' + rowIndex +
          '" value="' + escapeHTML(String(constraint.b)) + '" aria-label="第 ' + (rowIndex + 1) + ' 條限制式的右端值" autocomplete="off">' +
          '</div>' +
          '</div>'
        );
      })
      .join('');
  }

  function updateVarLabels() {
    qsa('[data-var-label]').forEach(function (node) {
      var index = Number(node.getAttribute('data-var-label'));
      node.innerHTML = variableInline(state.model.varNames[index] || 'x' + (index + 1));
    });
    qsa('[data-var-name]').forEach(function (input) {
      var index = Number(input.getAttribute('data-var-name'));
      input.setAttribute('aria-label', '第 ' + (index + 1) + ' 個變數的名稱');
    });
  }

  function renderModelPreview() {
    qs('#model-preview').innerHTML = modelLib.modelHTML(state.model);
    if (!state.model.constraints.length) {
      qs('#objective-preview').innerHTML = modelLib.objectiveHTML(state.model, { withCount: true });
    } else {
      qs('#objective-preview').innerHTML = modelLib.objectiveHTML(state.model, { withCount: true });
    }
  }

  function renderModelPreviewObjective() {
    qs('#objective-preview').innerHTML = modelLib.objectiveHTML(state.model, { withCount: true });
  }

  /* --------------------------------------------------------------------- */
  /* 求解                                                                  */
  /* --------------------------------------------------------------------- */

  function solveNow() {
    var validation = modelLib.validate(state.model);
    state.validation = validation;

    if (!validation.ok) {
      state.result = null;
      renderResultHeader();
      renderResultBody();
      setStatus('模型尚未完成', 'is-warn');
      return;
    }

    var input = modelLib.toSolverInput(state.model);
    var needsInteger = input.integer.some(Boolean) || input.binary.some(Boolean);
    var record = state.model.varNames.length <= 6 && state.model.constraints.length <= 9;
    var started = performance.now();
    var result;
    try {
      result = needsInteger
        ? solver.solveInteger(input, { record: false, nodeLimit: 5000, timeLimitMs: 8000 })
        : solver.solveLP(input, { record: record });
    } catch (error) {
      result = { ok: false, status: 'iteration-limit', message: error.message };
    }
    /* 分支定界停在上限但已有整數解：照常顯示，並標示「尚未證明最佳」 */
    if (result && result.status === 'limit' && result.x) {
      result.status = 'optimal';
      result.unproven = true;
    }
    state.lastSolveMs = Math.round(performance.now() - started);
    state.result = result;
    state.iterationIndex = null;

    if (result && result.status === 'optimal' && state.activeView === 'graph') {
      state.isoLevel = Number(result.z);
    }

    persistModel();
    renderResultHeader();
    renderResultBody();
    renderStatusLine();
  }

  var scheduleSolve = debounce(solveNow, DEBOUNCE_MS);

  function onModelEdit() {
    renderModelPreviewObjective();
    renderModelPreview();
    renderSourceBanner();
    if (state.autoSolve) {
      scheduleSolve();
    } else {
      setStatus('已修改，按「求解」更新結果', 'is-warn');
    }
  }

  /* --------------------------------------------------------------------- */
  /* 右側結果                                                              */
  /* --------------------------------------------------------------------- */

  function setStatus(text, tone) {
    var node = qs('#solve-status');
    if (!node) {
      return;
    }
    var dotClass = 'status-dot' + (tone === 'is-warn' ? ' is-warn' : tone === 'is-error' ? ' is-error' : '');
    node.innerHTML = '<span class="' + dotClass + '"></span>' + escapeHTML(text);
  }

  function renderStatusLine() {
    if (!state.result) {
      return;
    }
    if (state.result.status === 'optimal' && state.result.unproven) {
      setStatus('找到整數解（達到搜尋上限，未證明最佳）', 'is-warn');
    } else if (state.result.status === 'optimal') {
      setStatus('已算出最佳解（' + state.lastSolveMs + ' ms）');
    } else if (state.result.status === 'infeasible') {
      setStatus('這些限制不可能同時做到', 'is-error');
    } else if (state.result.status === 'unbounded') {
      setStatus('可以無限多，題目可能少了限制', 'is-warn');
    } else if (state.result.status === 'empty-model') {
      setStatus('還有數字沒填完', 'is-warn');
    } else {
      setStatus('求解失敗', 'is-error');
    }
  }

  function renderResultHeader() {
    renderResultHeaderContent();
    updateMobileBar();
  }

  function updateMobileBar() {
    var label = qs('#mobile-bar-label');
    var value = qs('#mobile-bar-value');
    if (!label || !value) {
      return;
    }
    var info = modelLib.metaOf(state.model);
    var result = state.result;
    if (result && result.status === 'optimal') {
      label.textContent = info.objectiveLabel + ' Z*';
      value.textContent =
        modelLib.fmtGrouped(result.z) + (info.objectiveUnit ? ' ' + info.objectiveUnit : '');
      return;
    }
    if (result && result.status === 'infeasible') {
      label.textContent = '求解結果';
      value.textContent = '無可行解';
      return;
    }
    if (result && result.status === 'unbounded') {
      label.textContent = '求解結果';
      value.textContent = '無界解';
      return;
    }
    label.textContent = '模型狀態';
    value.textContent = '待修正';
  }

  function renderResultHeaderContent() {
    var verdictLabel = qs('#verdict-label');
    var verdictValue = qs('#verdict-value');
    var verdictSub = qs('#verdict-sub');
    var result = state.result;
    var info = modelLib.metaOf(state.model);

    verdictValue.classList.remove('is-muted', 'is-error');

    if (!result) {
      var errors = state.validation ? state.validation.errors : [];
      verdictLabel.textContent = '模型狀態';
      verdictValue.textContent = '待修正';
      verdictValue.classList.add('is-muted');
      verdictSub.innerHTML =
        errors.length
          ? '<span class="kv"><span class="k">需要處理</span><span class="v">' + errors.length + ' 項</span></span>'
          : '';
      return;
    }

    if (result.status === 'optimal') {
      verdictLabel.textContent = info.objectiveLabel + '（最佳值）';
      verdictValue.innerHTML =
        escapeHTML(modelLib.fmtGrouped(result.z)) +
        (info.objectiveUnit
          ? '<span style="font-size:0.42em;font-family:var(--font-sans);font-weight:400;color:var(--ink-3);margin-left:8px">' +
            escapeHTML(info.objectiveUnit) + '</span>'
          : '');
      var parts = result.varInfo
        .filter(function (variable) {
          return variable.value.isPos();
        })
        .slice(0, 5)
        .map(function (variable) {
          return (
            '<span class="kv"><span class="k">' + escapeHTML(modelLib.variableLabel(state.model, variable.index)) +
            '</span><span class="eq">=</span><span class="v">' + escapeHTML(modelLib.fmtGrouped(variable.value)) + '</span></span>'
          );
        });
      if (!parts.length) {
        parts.push('<span class="kv"><span class="k">所有變數</span><span class="eq">=</span><span class="v">0</span></span>');
      }
      var positiveCount = result.varInfo.filter(function (variable) {
        return variable.value.isPos();
      }).length;
      if (positiveCount > 5) {
        parts.push('<span class="kv"><span class="k">另有</span><span class="v">' + (positiveCount - 5) + ' 個正值</span></span>');
      }
      if (result.integer) {
        parts.push('<span class="kv"><span class="k">類型</span><span class="v">整數解</span></span>');
      }
      verdictSub.innerHTML = parts.join('');
      return;
    }

    if (result.status === 'infeasible') {
      verdictLabel.textContent = '求解結果';
      verdictValue.textContent = '無可行解';
      verdictValue.classList.add('is-error');
      verdictSub.innerHTML =
        '<span class="kv"><span class="k">原因</span><span class="v">這些限制不可能同時做到，請檢查數字或 ≤／≥ 有沒有填反</span></span>';
      return;
    }

    if (result.status === 'unbounded') {
      verdictLabel.textContent = '求解結果';
      verdictValue.textContent = '無界解';
      verdictValue.classList.add('is-error');
      verdictSub.innerHTML =
        '<span class="kv"><span class="k">原因</span><span class="v">答案可以無限大（或無限小），題目可能少了某個上限</span></span>';
      return;
    }

    verdictLabel.textContent = '求解結果';
    verdictValue.textContent = result.message || '無法求解';
    verdictValue.classList.add('is-muted');
    verdictSub.innerHTML = '';
  }

  function renderResultBody() {
    var body = qs('#result-body');
    var result = state.result;
    updateTabsChrome();

    if (!result) {
      body.innerHTML = views.renderInvalid(state.validation ? state.validation.errors : []);
      return;
    }
    if (result.status === 'infeasible') {
      body.innerHTML = views.renderInfeasible(state.model, result);
      return;
    }
    if (result.status === 'unbounded') {
      body.innerHTML = views.renderUnbounded(state.model, result);
      return;
    }
    if (result.status === 'empty-model') {
      body.innerHTML = views.renderPending(
        '請先設定決策變數',
        '在最左側的「決策變數」區塊增加變數，並填入目標函數係數與限制式。'
      );
      return;
    }
    if (result.status !== 'optimal') {
      body.innerHTML = views.renderPending(
        '求解未完成',
        escapeHTML(result.message || '模型規模可能過大，請簡化後再試。')
      );
      return;
    }

    if (state.activeView === 'solution') {
      var showPlay = LPC.graphPlay && LPC.graphPlay.canShow(state.model, result);
      body.innerHTML = views.renderSolution(state.model, result, { graphHTML: showPlay ? LPC.graphPlay.html() : '' });
      if (showPlay) {
        LPC.graphPlay.bind(qs('#graph-play'), {
          model: state.model,
          result: result,
          onApply: function (edited) {
            edited.forEach(function (change) {
              state.model.constraints[change.index].b = change.to;
            });
            renderInputs();
            solveNow();
            toast('已套用：' + edited.map(function (change) {
              return change.label + ' ' + change.from + ' → ' + change.to;
            }).join('、'));
          }
        });
      }
    } else if (state.activeView === 'constraints') {
      body.innerHTML = views.renderConstraints(state.model, result);
    } else if (state.activeView === 'sensitivity') {
      body.innerHTML = views.renderSensitivity(state.model, result);
    } else if (state.activeView === 'graph') {
      body.innerHTML = views.renderGraph(state.model, result, { isoLevel: state.isoLevel });
      bindGraphControls();
    } else if (state.activeView === 'simplex') {
      body.innerHTML = views.renderSimplex(state.model, result, {
        iterationIndex: state.iterationIndex === null ? undefined : state.iterationIndex
      });
    } else if (state.activeView === 'integer') {
      body.innerHTML = views.renderInteger(state.model, result);
    }
    updateTabsChrome();
  }

  function updateTabsChrome() {
    var isInteger = !!(
      state.result &&
      state.result.status === 'optimal' &&
      (state.result.integer || state.model.integer.some(Boolean) || state.model.binary.some(Boolean))
    );
    var integerTab = qs('#tab-integer');
    var simplexTab = qs('[data-view="simplex"]');
    integerTab.hidden = !isInteger;
    if (simplexTab) {
      simplexTab.hidden = isInteger || state.model.varNames.length > 6;
    }
    var graphTab = qs('[data-view="graph"]');
    if (graphTab) {
      graphTab.hidden = state.model.varNames.length !== 2;
    }
  }

  function activateView(viewName) {
    state.activeView = viewName;
    qsa('.result-tabs [data-view]').forEach(function (button) {
      var active = button.getAttribute('data-view') === viewName;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    renderResultBody();
  }

  /* --------------------------------------------------------------------- */
  /* 圖形互動                                                              */
  /* --------------------------------------------------------------------- */

  function bindGraphControls() {
    var slider = qs('#iso-slider');
    if (!slider || !state.result) {
      return;
    }
    slider.addEventListener('input', function () {
      var value = Number(slider.value);
      state.isoLevel = value;
      var readout = qs('#iso-readout');
      if (readout) {
        readout.textContent = 'Z = ' + modelLib.fmtGrouped(value);
      }
      var frame = qs('.graph-frame');
      if (frame) {
        var rendered = LPC.graph.render({
          model: state.model,
          result: state.result,
          isoLevel: value,
          showIntegers: true
        });
        var svgHost = frame.querySelector('.graph-svg');
        if (svgHost) {
          var wrapper = document.createElement('div');
          wrapper.innerHTML = rendered.svg;
          svgHost.replaceWith(wrapper.firstChild);
        }
      }
    });
  }

  /* --------------------------------------------------------------------- */
  /* 模式切換                                                              */
  /* --------------------------------------------------------------------- */

  var MORE_MODES = { library: '範本庫', goal: '目標規劃', network: '網路模型' };

  function setMoreMenu(open) {
    var toggle = qs('#mode-more-toggle');
    var menu = qs('#mode-more-menu');
    if (!toggle || !menu) {
      return;
    }
    menu.hidden = !open;
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function renderModeChrome() {
    qsa('.mode-switch [data-mode]').forEach(function (button) {
      var active = button.getAttribute('data-mode') === state.mode;
      button.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    /* 「更多題型」選單：選到其中一個時，按鈕顯示它的名稱並標成目前分頁 */
    var moreToggle = qs('#mode-more-toggle');
    if (moreToggle) {
      var inMore = Object.prototype.hasOwnProperty.call(MORE_MODES, state.mode);
      moreToggle.classList.toggle('is-current', inMore);
      qs('#mode-more-label').textContent = inMore ? MORE_MODES[state.mode] : '更多題型';
    }
    setMoreMenu(false);
    qsa('.panel').forEach(function (panel) {
      var id = panel.id.replace('panel-', '');
      var active = id === state.mode;
      panel.classList.toggle('is-active', active);
      panel.hidden = !active;
    });
    /* 目標規劃與網路模型分頁有自己的結果面板：切換右側顯示哪一組 */
    var goalMode = state.mode === 'goal';
    var networkMode = state.mode === 'network';
    var textMode = state.mode === 'text';
    document.body.classList.toggle('mode-goal', goalMode);
    document.body.classList.toggle('mode-network', networkMode);
    document.body.classList.toggle('mode-text', textMode);
    var textPane = qs('#nl-pane');
    if (textPane) {
      textPane.hidden = !textMode;
    }
    var goalResult = qs('#goal-result');
    if (goalResult) {
      goalResult.hidden = !goalMode;
    }
    var networkResult = qs('#net-result');
    if (networkResult) {
      networkResult.hidden = !networkMode;
    }
    ['#result-head', '.pane-result > .result-tabs', '#result-body'].forEach(function (selector) {
      var node = qs(selector);
      if (node) {
        node.hidden = goalMode || networkMode || textMode;
      }
    });
  }

  function switchMode(mode) {
    state.mode = mode;
    try {
      localStorage.setItem('lpc.mode', mode);
    } catch (error) {
      /* 忽略 */
    }
    renderModeChrome();
    if (mode === 'library') {
      renderLibrary();
    }
    if (mode === 'text') {
      renderNlResult();
    }
    if (mode === 'goal' && LPC.goalUI) {
      LPC.goalUI.init();
    }
    if (mode === 'network' && LPC.networkUI) {
      LPC.networkUI.init();
    }
  }

  /** 由其他分頁（網路模型等）把建好的模型送進「自訂模型」並求解 */
  function loadModel(model, label) {
    state.model = model;
    state.source = { kind: 'template', label: label || '外部模型' };
    state.activeView = 'solution';
    renderInputs();
    renderSourceBanner();
    solveNow();
    switchMode('model');
    activateView('solution');
    toast('已算出答案，可在「自己填數字」修改數字');
  }

  /* --------------------------------------------------------------------- */
  /* 輸入事件                                                              */
  /* --------------------------------------------------------------------- */

  function bindEvents() {
    qsa('.mode-switch [data-mode]').forEach(function (button) {
      button.addEventListener('click', function () {
        switchMode(button.getAttribute('data-mode'));
      });
    });
    var moreToggle = qs('#mode-more-toggle');
    if (moreToggle) {
      moreToggle.addEventListener('click', function (event) {
        event.stopPropagation();
        setMoreMenu(qs('#mode-more-menu').hidden);
      });
      document.addEventListener('click', function (event) {
        if (!event.target.closest('.mode-more')) {
          setMoreMenu(false);
        }
      });
      document.addEventListener('keydown', function (event) {
        if (event.key === 'Escape' && !qs('#mode-more-menu').hidden) {
          setMoreMenu(false);
          moreToggle.focus();
        }
      });
    }

    qsa('[data-sense]').forEach(function (button) {
      button.addEventListener('click', function () {
        state.model.sense = button.getAttribute('data-sense');
        renderSense();
        onModelEdit();
      });
    });

    qs('#objective-label').addEventListener('input', function (event) {
      state.model.meta.objectiveLabel = event.target.value;
      onModelEdit();
    });
    qs('#objective-unit').addEventListener('input', function (event) {
      state.model.meta.objectiveUnit = event.target.value;
      onModelEdit();
    });

    qs('#nonneg').addEventListener('change', function (event) {
      state.model.nonNeg = event.target.checked;
      onModelEdit();
    });

    qs('#var-minus').addEventListener('click', function () {
      resizeVariables(state.model.varNames.length - 1);
    });
    qs('#var-plus').addEventListener('click', function () {
      resizeVariables(state.model.varNames.length + 1);
    });

    qs('#add-constraint').addEventListener('click', function () {
      addConstraint();
    });

    qs('#clear-constraints').addEventListener('click', function () {
      if (!state.model.constraints.length) {
        return;
      }
      openDialog({
        title: '清除所有限制式？',
        body:
          '<p>這會移除全部 ' +
          state.model.constraints.length +
          ' 條限制式，目標函數與變數設定會保留。此操作無法復原。</p>',
        foot: [
          { label: '取消', className: 'btn btn-quiet', onClick: closeDialog },
          {
            label: '清除限制式',
            className: 'btn btn-primary',
            onClick: function () {
              state.model.constraints = [];
              renderConstraintList();
              onModelEdit();
              closeDialog();
              toast('已清除所有限制式');
            }
          }
        ]
      });
    });

    qs('#btn-solve').addEventListener('click', function () {
      solveNow();
      toast('已重新求解');
    });

    qs('#auto-solve').addEventListener('change', function (event) {
      state.autoSolve = event.target.checked;
      if (state.autoSolve) {
        solveNow();
      }
    });

    qs('#copy-model').addEventListener('click', function () {
      copyText(modelLib.modelText(state.model)).then(function () {
        toast('模型文字已複製');
      });
    });

    qs('#download-json').addEventListener('click', function () {
      download('lp-model.json', JSON.stringify(state.model, null, 2));
      toast('已下載模型 JSON');
    });

    qs('#source-banner-reset').addEventListener('click', function () {
      state.model = modelLib.create({
        sense: 'max',
        varNames: ['x1', 'x2'],
        c: ['0', '0'],
        constraints: [{ a: ['1', '0'], op: '<=', b: '10', label: '' }],
        meta: {}
      });
      state.source = null;
      renderInputs();
      renderSourceBanner();
      solveNow();
    });

    bindDelegatedInputs();
    bindResultTabs();
    bindTopbarDialogs();
    bindKeyboard();
    bindLibrary();
    bindTextMode();
  }

  function bindDelegatedInputs() {
    var paneInput = qs('.pane-input');

    paneInput.addEventListener('input', function (event) {
      var target = event.target;
      if (target.matches('[data-obj]')) {
        state.model.c[Number(target.getAttribute('data-obj'))] = target.value;
        markValid(target, isValidNumber(target.value));
        onModelEdit();
        return;
      }
      if (target.matches('[data-con-coef]')) {
        var coefKey = target.getAttribute('data-con-coef').split('-');
        state.model.constraints[Number(coefKey[0])].a[Number(coefKey[1])] = target.value;
        markValid(target, isValidNumber(target.value));
        onModelEdit();
        return;
      }
      if (target.matches('[data-con-rhs]')) {
        state.model.constraints[Number(target.getAttribute('data-con-rhs'))].b = target.value;
        markValid(target, isValidNumber(target.value));
        onModelEdit();
        return;
      }
      if (target.matches('[data-con-label]')) {
        state.model.constraints[Number(target.getAttribute('data-con-label'))].label = target.value;
        onModelEdit();
        return;
      }
      if (target.matches('[data-var-name]')) {
        var index = Number(target.getAttribute('data-var-name'));
        state.model.varNames[index] = target.value || 'x' + (index + 1);
        updateVarLabels();
        renderModelPreview();
        onModelEdit();
      }
    });

    paneInput.addEventListener('change', function (event) {
      var target = event.target;
      if (target.matches('[data-con-op]')) {
        state.model.constraints[Number(target.getAttribute('data-con-op'))].op = target.value;
        onModelEdit();
        return;
      }
      if (target.matches('[data-var-int]')) {
        var intIndex = Number(target.getAttribute('data-var-int'));
        state.model.integer[intIndex] = target.checked;
        if (target.checked) {
          state.model.binary[intIndex] = false;
          qs('[data-var-bin="' + intIndex + '"]').checked = false;
        }
        onModelEdit();
        return;
      }
      if (target.matches('[data-var-bin]')) {
        var binIndex = Number(target.getAttribute('data-var-bin'));
        state.model.binary[binIndex] = target.checked;
        if (target.checked) {
          state.model.integer[binIndex] = true;
          qs('[data-var-int="' + binIndex + '"]').checked = true;
        }
        onModelEdit();
      }
    });

    paneInput.addEventListener('click', function (event) {
      var removeButton = event.target.closest('[data-remove-con]');
      if (!removeButton) {
        return;
      }
      var index = Number(removeButton.getAttribute('data-remove-con'));
      state.model.constraints.splice(index, 1);
      renderConstraintList();
      onModelEdit();
    });
  }

  function isValidNumber(text) {
    try {
      LPC.Frac.coerce(text);
      return true;
    } catch (error) {
      return false;
    }
  }

  function markValid(input, valid) {
    if (valid) {
      input.removeAttribute('aria-invalid');
    } else {
      input.setAttribute('aria-invalid', 'true');
    }
  }

  function resizeVariables(count) {
    var target = Math.max(1, Math.min(modelLib.MAX_MANUAL_VARIABLES, count));
    var current = state.model.varNames.length;
    if (target === current) {
      return;
    }
    if (target > current) {
      for (var index = current; index < target; index += 1) {
        state.model.varNames.push('x' + (index + 1));
        state.model.c.push('0');
        state.model.integer.push(false);
        state.model.binary.push(false);
        state.model.constraints.forEach(function (constraint) {
          constraint.a.push('0');
        });
      }
    } else {
      state.model.varNames.length = target;
      state.model.c.length = target;
      state.model.integer.length = target;
      state.model.binary.length = target;
      state.model.constraints.forEach(function (constraint) {
        constraint.a.length = target;
      });
      if (state.model.meta.variableLabels) {
        state.model.meta.variableLabels.length = target;
      }
    }
    renderInputs();
    onModelEdit();
  }

  function addConstraint() {
    var zeros = state.model.varNames.map(function () {
      return '0';
    });
    state.model.constraints.push({
      a: zeros,
      op: '<=',
      b: '',
      label: ''
    });
    renderConstraintList();
    var inputs = qsa('[data-con-coef]');
    var last = qsa('[data-con-rhs]');
    if (last.length) {
      last[last.length - 1].focus();
    }
    void inputs;
    onModelEdit();
  }

  /* --------------------------------------------------------------------- */
  /* 結果分頁                                                              */
  /* --------------------------------------------------------------------- */

  function bindResultTabs() {
    qsa('.result-tabs [data-view]').forEach(function (button) {
      button.addEventListener('click', function () {
        activateView(button.getAttribute('data-view'));
      });
    });

    qs('#result-body').addEventListener('click', function (event) {
      var chip = event.target.closest('[data-iteration]');
      if (chip) {
        state.iterationIndex = Number(chip.getAttribute('data-iteration'));
        renderResultBody();
      }
    });
  }

  /* --------------------------------------------------------------------- */
  /* 例題、範本、文字建模                                                  */
  /* --------------------------------------------------------------------- */

  /** 「說明」開關：預設精簡畫面，只有打開時才顯示各區塊的提示與說明文字 */
  function setTips(on) {
    document.body.classList.toggle('show-tips', on);
    var button = qs('#btn-tips');
    if (button) {
      button.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    try {
      localStorage.setItem('lpc.tips', on ? '1' : '0');
    } catch (error) {
      /* 忽略 */
    }
  }

  function bindTopbarDialogs() {
    qs('#btn-examples').addEventListener('click', openExamplesDialog);
    qs('#btn-share').addEventListener('click', openShareDialog);
    qs('#btn-export').addEventListener('click', openExportDialog);
    qs('#btn-help').addEventListener('click', openHelpDialog);
    qs('#btn-theme').addEventListener('click', toggleTheme);
    qs('#btn-tips').addEventListener('click', function () {
      setTips(!document.body.classList.contains('show-tips'));
      toast(document.body.classList.contains('show-tips') ? '已顯示說明文字' : '已隱藏說明文字（精簡畫面）');
    });
    var tipsOn = false;
    try {
      tipsOn = localStorage.getItem('lpc.tips') === '1';
    } catch (error) {
      tipsOn = false;
    }
    setTips(tipsOn);
    qs('#mobile-bar-jump').addEventListener('click', function () {
      var target = qs('.pane-result');
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        target.setAttribute('tabindex', '-1');
        target.focus({ preventScroll: true });
      }
    });
    qs('#dialog-close').addEventListener('click', closeDialog);
    qs('#dialog-backdrop').addEventListener('click', function (event) {
      if (event.target === qs('#dialog-backdrop')) {
        closeDialog();
      }
    });
  }

  function openExamplesDialog() {
    var items = LPC.examples
      .map(function (example, index) {
        return (
          '<button type="button" class="example-item" data-example="' + example.id + '">' +
          '<div class="example-name">' + escapeHTML(example.name) + '</div>' +
          '<div class="example-tagline">' + escapeHTML(example.tagline) + '</div>' +
          '<div class="example-tags">' +
          example.tags
            .map(function (tag) {
              return '<span class="example-tag">' + escapeHTML(tag) + '</span>';
            })
            .join('') +
          '</div></button>'
        );
      })
      .join('');
    openDialog({
      title: '例題庫（' + LPC.examples.length + ' 題）',
      body:
        '<p style="color:var(--ink-2);font-size:13px;margin-bottom:12px">' +
        '選一題載入，系統會直接帶入完整模型並求解。全部例題皆為管理數學課程常見題型。</p>' +
        '<div class="example-list">' + items + '</div>',
      foot: [{ label: '關閉', className: 'btn btn-quiet', onClick: closeDialog }],
      onMount: function (body) {
        qsa('[data-example]', body).forEach(function (button) {
          button.addEventListener('click', function () {
            var example = LPC.findExample(button.getAttribute('data-example'));
            if (!example) {
              return;
            }
            state.model = example.build();
            state.source = { kind: 'example', label: '例題：' + example.name };
            state.activeView = 'solution';
            renderInputs();
            renderSourceBanner();
            solveNow();
            switchMode('model');
            activateView('solution');
            closeDialog();
            toast('已載入「' + example.name + '」');
          });
        });
      }
    });
    void exampleCount;
  }

  function renderSourceBanner() {
    var banner = qs('#source-banner');
    if (!state.source) {
      banner.hidden = true;
      return;
    }
    banner.hidden = false;
    qs('#source-banner-text').textContent = state.source.label + '　（可繼續編輯）';
  }

  function openShareDialog() {
    var token = modelLib.encode(state.model);
    var url = location.origin + location.pathname + '#m=' + token;
    openDialog({
      title: '分享這個模型',
      body:
        '<p>底下的連結包含完整的模型設定（係數、限制式、變數型態），' +
        '貼給同學或組員就能直接開啟同一個題目。</p>' +
        '<div class="share-field">' +
        '<input class="input" id="share-url" readonly value="' + escapeHTML(url) + '">' +
        '</div>' +
        '<p style="font-size:12px;color:var(--ink-3);margin-top:8px">連結長度 ' + url.length + ' 字元。' +
        '若在沒有網路的情況下使用，請改用「匯出 → 下載 JSON」交換模型檔。</p>',
      foot: [
        { label: '關閉', className: 'btn btn-quiet', onClick: closeDialog },
        {
          label: '複製連結',
          className: 'btn btn-primary',
          onClick: function () {
            copyText(url).then(function () {
              toast('分享連結已複製');
              closeDialog();
            });
          }
        }
      ],
      onMount: function (body) {
        var input = qs('#share-url', body);
        if (input) {
          input.addEventListener('focus', function () {
            input.select();
          });
        }
      }
    });
  }

  /**
   * CSV 文字欄位：加引號、跳脫引號，並在 = + - @ 開頭時前置 ' 避免 Excel 當成公式執行（CSV injection）。
   */
  function csvText(value) {
    var text = String(value === undefined || value === null ? '' : value);
    if (/^[=+\-@\t\r]/.test(text)) {
      text = "'" + text;
    }
    return '"' + text.replace(/"/g, '""') + '"';
  }

  /** CSV 數字欄位：一般減號、小數（Excel 會把 1/3 當成日期、把 −3 當成文字） */
  function csvNumber(value) {
    try {
      return LPC.Frac.coerce(value).toDecimal(10);
    } catch (error) {
      return csvText(value);
    }
  }

  function buildCsv() {
    if (!state.result || state.result.status !== 'optimal') {
      return '變數,最佳值\n';
    }
    var lines = ['變數,最佳值,減價成本'];
    state.result.varInfo.forEach(function (variable) {
      lines.push(
        [
          csvText(modelLib.variableLabel(state.model, variable.index)),
          csvNumber(variable.value),
          csvNumber(variable.reducedCost)
        ].join(',')
      );
    });
    lines.push('');
    lines.push([csvText('目標值 Z*'), csvNumber(state.result.z)].join(','));
    lines.push('');
    lines.push('限制式,左側值,右側值,鬆弛或盈餘,是否緊束,影子價格');
    state.model.constraints.forEach(function (constraint, index) {
      var analysis = state.result.constraints[index];
      if (!analysis) {
        return;
      }
      lines.push(
        [
          csvText(modelLib.constraintText(state.model, constraint)),
          csvNumber(analysis.lhs),
          csvNumber(analysis.rhs),
          csvNumber(analysis.slack),
          analysis.binding ? '是' : '否',
          csvNumber(analysis.shadow)
        ].join(',')
      );
    });
    return lines.join('\r\n');
  }

  /** 匯入先前「下載 JSON」的模型檔 */
  function importJsonFile(file) {
    if (!file) {
      return;
    }
    if (file.size > 512 * 1024) {
      toast('檔案太大（上限 512 KB），不像是本計算器匯出的模型。', 'error');
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      var imported = null;
      try {
        imported = modelLib.fromJSON(JSON.parse(String(reader.result)));
      } catch (error) {
        imported = null;
      }
      if (!imported) {
        toast('無法讀取：這不是本計算器匯出的線性規劃模型 JSON。', 'error');
        return;
      }
      closeDialog();
      loadModel(imported, '匯入的 JSON：' + file.name.slice(0, 40));
    };
    reader.onerror = function () {
      toast('讀取檔案失敗', 'error');
    };
    reader.readAsText(file);
  }

  function openExportDialog() {
    openDialog({
      title: '匯出與列印',
      body:
        '<h3>列印成 PDF 報告</h3>' +
        '<p>產生一頁式求解報告，內容包含數學模型、最佳解、限制式分析、敏感度與圖形。' +
        '在列印對話框中選擇「另存為 PDF」即可。</p>' +
        '<h3>下載資料</h3>' +
        '<p>JSON 檔可完整還原模型，按「匯入 JSON」即可載回；CSV 適合貼到 Excel 或報告中。</p>' +
        '<h3>複製</h3>' +
        '<p>可直接複製純文字的數學模型，貼到 Word 或報告裡。</p>',
      foot: [
        { label: '關閉', className: 'btn btn-quiet', onClick: closeDialog },
        {
          label: '匯入 JSON',
          className: 'btn btn-outline',
          onClick: function () {
            var picker = document.createElement('input');
            picker.type = 'file';
            picker.accept = '.json,application/json';
            picker.addEventListener('change', function () {
              importJsonFile(picker.files && picker.files[0]);
            });
            picker.click();
          }
        },
        {
          label: '複製模型文字',
          className: 'btn btn-outline',
          onClick: function () {
            copyText(modelLib.modelText(state.model)).then(function () {
              toast('模型文字已複製');
            });
          }
        },
        {
          label: '下載 CSV',
          className: 'btn btn-outline',
          onClick: function () {
            download('lp-solution.csv', '\ufeff' + buildCsv(), 'text/csv;charset=utf-8');
            toast('已下載 CSV');
          }
        },
        {
          label: '列印／存成 PDF',
          className: 'btn btn-primary',
          onClick: function () {
            printReport();
          }
        }
      ]
    });
  }

  function printReport() {
    var host = qs('#print-report');
    host.innerHTML = views.buildPrintReport(state.model, state.result);
    host.setAttribute('aria-hidden', 'false');
    closeDialog();
    setTimeout(function () {
      global.print();
    }, 120);
  }

  function openHelpDialog() {
    openDialog({
      title: '操作說明',
      body:
        '<h3>建立模型的順序</h3>' +
        '<ol>' +
        '<li><b>問題設定</b>：選擇最大化或最小化，必要時填寫目標名稱與單位（這些文字會出現在結果解讀中）。</li>' +
        '<li><b>決策變數</b>：設定變數個數；可個別勾選「整數」或「0-1」，系統會自動改用分支定界法。</li>' +
        '<li><b>目標函數</b>：填入每個變數的單位貢獻（可輸入分數，例如 <span class="kbd">7/3</span>）。</li>' +
        '<li><b>限制式</b>：設定係數、≤／=／≥ 與右端值；右端值可留白，系統視為 0。</li>' +
        '</ol>' +
        '<h3>結果分頁</h3>' +
        '<ul>' +
        '<li><b>最佳解</b>：決策組合與管理意涵（自動把數學結果翻譯成管理語言）。</li>' +
        '<li><b>限制分析</b>：每條限制式的用量、鬆弛量與是否成為瓶頸。</li>' +
        '<li><b>敏感度</b>：影子價格、右端與目標係數的允許範圍。</li>' +
        '<li><b>圖形</b>（兩變數）：可行區域、等利潤線；拖動滑桿可看到等利潤線平移。</li>' +
        '<li><b>單純形法</b>：逐張檢視 pivot 過程，適合對照課本驗算。</li>' +
        '</ul>' +
        '<h3>鍵盤快捷鍵</h3>' +
        '<div class="shortcut-list">' +
        '<span><span class="kbd">Ctrl</span> / <span class="kbd">⌘</span> + <span class="kbd">Enter</span></span><span>立即求解</span>' +
        '<span><span class="kbd">1</span> ~ <span class="kbd">6</span></span><span>切換結果分頁</span>' +
        '<span><span class="kbd">E</span></span><span>開啟例題庫</span>' +
        '<span><span class="kbd">T</span></span><span>切換深色模式</span>' +
        '<span><span class="kbd">?</span></span><span>顯示這份說明</span>' +
        '<span><span class="kbd">Esc</span></span><span>關閉對話框</span>' +
        '</div>' +
        '<h3>計算方式</h3>' +
        '<p>求解器以 BigInt 分數進行精確運算，因此影子價格與敏感度範圍不會出現浮點誤差；' +
        '例如 50/3 會顯示為 <b>50/3</b> 而不是 16.6667。</p>',
      foot: [{ label: '開始使用', className: 'btn btn-primary', onClick: closeDialog }]
    });
  }

  /* --------------------------------------------------------------------- */
  /* 對話框                                                                */
  /* --------------------------------------------------------------------- */

  var dialogState = { onClose: null };

  function openDialog(options) {
    var backdrop = qs('#dialog-backdrop');
    qs('#dialog-title').textContent = options.title || '';
    var body = qs('#dialog-body');
    body.innerHTML = options.body || '';
    var foot = qs('#dialog-foot');
    foot.innerHTML = '';
    (options.foot || []).forEach(function (action) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = action.className || 'btn btn-quiet';
      button.textContent = action.label;
      button.addEventListener('click', action.onClick);
      foot.appendChild(button);
    });
    backdrop.hidden = false;
    dialogState.onClose = options.onClose || null;
    if (options.onMount) {
      options.onMount(body);
    }
    var focusTarget = body.querySelector('input, button, select, textarea') || qs('#dialog-close');
    if (focusTarget) {
      setTimeout(function () {
        focusTarget.focus();
      }, 40);
    }
  }

  function closeDialog() {
    qs('#dialog-backdrop').hidden = true;
    if (dialogState.onClose) {
      dialogState.onClose();
      dialogState.onClose = null;
    }
  }

  /* --------------------------------------------------------------------- */
  /* 範本庫                                                                */
  /* --------------------------------------------------------------------- */

  function renderLibrary() {
    var host = qs('#library-cards');
    host.innerHTML = LPC.templates
      .map(function (template) {
        return (
          '<button type="button" class="template-card' +
          (state.templateId === template.id ? ' is-selected' : '') +
          '" data-template="' + template.id + '">' +
          '<div class="template-name">' + escapeHTML(template.name) +
          '<span class="template-sub">' + escapeHTML(template.subtitle) + '</span></div>' +
          '<div class="template-desc">' + escapeHTML(template.description) + '</div>' +
          '</button>'
        );
      })
      .join('');
    qsa('[data-template]', host).forEach(function (card) {
      card.addEventListener('click', function () {
        selectTemplate(card.getAttribute('data-template'));
      });
    });
    if (state.templateId) {
      var template = LPC.findTemplate(state.templateId);
      if (template) {
        renderTemplateForm(template);
      }
    }
  }

  function selectTemplate(id) {
    var template = LPC.findTemplate(id);
    if (!template) {
      return;
    }
    state.templateId = id;
    state.templateDraft = {
      rows: template.form.rows.map(function (name, index) {
        return { name: name, total: String(template.form.rowTotals[index]) };
      }),
      cols: template.form.cols.map(function (name, index) {
        return { name: name, total: String(template.form.colTotals[index]) };
      }),
      cells: template.form.cells.map(function (line) {
        return line.map(function (value) {
          return String(value);
        });
      })
    };
    renderLibrary();
    qs('#template-form-section').hidden = false;
    qs('#template-form-title').textContent = template.name + ' · 資料輸入';
    qs('#template-form-hint').textContent = template.form.cellLabel + '（可直接修改表格內容）';
  }

  function renderTemplateForm(template) {
    var draft = state.templateDraft;
    var section = qs('#template-form-section');
    section.hidden = false;
    var showTotals = template.id !== 'assignment';

    var head =
      '<tr><th class="corner">' + escapeHTML(template.form.cellLabel) + '</th>' +
      draft.cols
        .map(function (col, index) {
          return (
            '<th><input class="input input-name" data-col-name="' + index + '" value="' +
            escapeHTML(col.name) + '" aria-label="第 ' + (index + 1) + ' 個' + escapeHTML(template.form.colAxis.label) + '名稱"></th>'
          );
        })
        .join('') +
      (showTotals ? '<th class="row-total">' + escapeHTML(template.form.rowAxis.totalLabel) + '</th>' : '') +
      '</tr>';

    var totalRow = '';
    if (showTotals) {
      totalRow =
        '<tr><th class="corner">' + escapeHTML(template.form.colAxis.totalLabel) + '</th>' +
        draft.cols
          .map(function (col, index) {
            return (
              '<td class="col-total"><input class="input" data-col-total="' + index + '" value="' +
              escapeHTML(col.total) + '" aria-label="' + escapeHTML(col.name) + ' 的' +
              escapeHTML(template.form.colAxis.totalLabel) + '"></td>'
            );
          })
          .join('') +
        '<td class="col-total muted" id="col-total-sum">Σ</td></tr>';
    }

    var body = draft.rows
      .map(function (row, rowIndex) {
        return (
          '<tr>' +
          '<th class="row-head"><input class="input input-name" data-row-name="' + rowIndex + '" value="' +
          escapeHTML(row.name) + '" aria-label="第 ' + (rowIndex + 1) + ' 個' + escapeHTML(template.form.rowAxis.label) + '名稱"></th>' +
          draft.cols
            .map(function (col, colIndex) {
              return (
                '<td><input class="input" data-cell="' + rowIndex + '-' + colIndex + '" value="' +
                escapeHTML(String(draft.cells[rowIndex][colIndex] === undefined ? 0 : draft.cells[rowIndex][colIndex])) +
                '" aria-label="' + escapeHTML(row.name) + ' 到 ' + escapeHTML(col.name) + ' 的成本"></td>'
              );
            })
            .join('') +
          (showTotals
            ? '<td class="row-total"><input class="input" data-row-total="' + rowIndex + '" value="' +
              escapeHTML(row.total) + '" aria-label="' + escapeHTML(row.name) + ' 的' +
              escapeHTML(template.form.rowAxis.totalLabel) + '"></td>'
            : '') +
          '</tr>'
        );
      })
      .join('');

    qs('#template-form').innerHTML =
      '<div class="table-scroll"><table class="matrix-table"><thead>' + head + '</thead><tbody>' +
      totalRow + body + '</tbody></table></div>' +
      '<div class="matrix-hint">' +
      '<span>列：' + escapeHTML(template.form.rowAxis.label) + '；欄：' + escapeHTML(template.form.colAxis.label) + '</span>' +
      '<span id="matrix-balance"></span>' +
      '</div>' +
      '<div class="step-actions" style="margin-top:10px">' +
      '<button type="button" class="btn btn-small btn-outline" id="matrix-add-row">＋ 新增一列</button>' +
      '<button type="button" class="btn btn-small btn-outline" id="matrix-add-col">＋ 新增一欄</button>' +
      '<button type="button" class="btn btn-small btn-quiet" id="matrix-remove-row">移除最後一列</button>' +
      '<button type="button" class="btn btn-small btn-quiet" id="matrix-remove-col">移除最後一欄</button>' +
      '</div>';

    bindMatrixEvents(template);
    updateMatrixBalance(template);
  }

  function bindMatrixEvents() {
    var host = qs('#template-form');
    if (host.dataset.bound === 'true') {
      return;
    }
    host.dataset.bound = 'true';

    host.addEventListener('input', function (event) {
      var target = event.target;
      var draft = state.templateDraft;
      if (!draft) {
        return;
      }
      if (target.matches('[data-cell]')) {
        var cellKey = target.getAttribute('data-cell').split('-');
        draft.cells[Number(cellKey[0])][Number(cellKey[1])] = target.value;
      } else if (target.matches('[data-row-total]')) {
        draft.rows[Number(target.getAttribute('data-row-total'))].total = target.value;
      } else if (target.matches('[data-col-total]')) {
        draft.cols[Number(target.getAttribute('data-col-total'))].total = target.value;
      } else if (target.matches('[data-row-name]')) {
        draft.rows[Number(target.getAttribute('data-row-name'))].name = target.value;
      } else if (target.matches('[data-col-name]')) {
        draft.cols[Number(target.getAttribute('data-col-name'))].name = target.value;
      }
      updateMatrixBalance(LPC.findTemplate(state.templateId));
    });

    host.addEventListener('click', function (event) {
      var button = event.target.closest('button');
      if (!button || !button.id) {
        return;
      }
      var template = LPC.findTemplate(state.templateId);
      var draft = state.templateDraft;
      if (!template || !draft) {
        return;
      }
      if (button.id === 'matrix-add-row') {
        draft.rows.push({ name: 'R' + (draft.rows.length + 1), total: '0' });
        draft.cells.push(
          draft.cols.map(function () {
            return '0';
          })
        );
        renderTemplateForm(template);
      } else if (button.id === 'matrix-add-col') {
        draft.cols.push({ name: 'C' + (draft.cols.length + 1), total: '0' });
        draft.cells.forEach(function (line) {
          line.push('0');
        });
        renderTemplateForm(template);
      } else if (button.id === 'matrix-remove-row') {
        if (draft.rows.length <= 2) {
          toast('至少要保留兩列', 'error');
          return;
        }
        draft.rows.pop();
        draft.cells.pop();
        renderTemplateForm(template);
      } else if (button.id === 'matrix-remove-col') {
        if (draft.cols.length <= 2) {
          toast('至少要保留兩欄', 'error');
          return;
        }
        draft.cols.pop();
        draft.cells.forEach(function (line) {
          line.pop();
        });
        renderTemplateForm(template);
      }
    });
  }

  function updateMatrixBalance(template) {
    var node = qs('#matrix-balance');
    if (!node) {
      return;
    }
    var draft = state.templateDraft;
    if (template.id === 'assignment') {
      node.textContent = draft.rows.length + ' × ' + draft.cols.length + ' 指派組合';
      return;
    }
    var supply = draft.rows.reduce(function (sum, row) {
      return sum + (Number(row.total) || 0);
    }, 0);
    var demand = draft.cols.reduce(function (sum, col) {
      return sum + (Number(col.total) || 0);
    }, 0);
    var sumCell = qs('#col-total-sum');
    if (sumCell) {
      sumCell.textContent = 'Σ ' + demand;
    }
    if (template.id === 'transport') {
      node.textContent = supply === demand
        ? '供需平衡：' + supply + ' = ' + demand
        : '供需不平衡：供給 ' + supply + '、需求 ' + demand + '（系統會自動補虛擬列／欄）';
    } else {
      node.textContent = '資源 ' + draft.rows.length + ' 項、產品 ' + draft.cols.length + ' 項';
    }
  }

  function bindLibrary() {
    qs('#template-build').addEventListener('click', function () {
      var template = LPC.findTemplate(state.templateId);
      if (!template) {
        return;
      }
      var draft = state.templateDraft;
      var input = {
        rows: draft.rows.map(function (row) {
          return { name: row.name, total: row.total };
        }),
        cols: draft.cols.map(function (col) {
          return { name: col.name, total: col.total };
        }),
        cells: draft.cells
      };
      var built = template.build(input);
      state.model = built.model;
      state.source = {
        kind: 'template',
        label: '範本：' + template.name + '（' + draft.rows.length + ' × ' + draft.cols.length + '）'
      };
      state.activeView = 'solution';
      renderInputs();
      renderSourceBanner();
      solveNow();
      switchMode('model');
      activateView('solution');
      if (built.notes && built.notes.length) {
        toast(built.notes[0]);
      } else {
        toast('已建立模型並求解');
      }
    });

    qs('#template-cancel').addEventListener('click', function () {
      state.templateId = null;
      state.templateDraft = null;
      qs('#template-form-section').hidden = true;
      renderLibrary();
    });
  }

  /* --------------------------------------------------------------------- */
  /* 文字建模                                                              */
  /* --------------------------------------------------------------------- */

  function bindTextMode() {
    qsa('[data-sample]').forEach(function (chip) {
      chip.addEventListener('click', function () {
        var key = chip.getAttribute('data-sample');
        var input = qs('#nl-input');
        if (key === 'algebraic') {
          input.value =
            'max z = 30x1 + 50x2\n' +
            's.t.\n' +
            '人力: 2x1 + 3x2 <= 120\n' +
            '原料: x1 + 2x2 <= 80\n' +
            'x1, x2 >= 0';
        } else if (key === 'shorthand') {
          input.value =
            'max\n' +
            '利潤 30 50\n' +
            '人力 2 3 <= 120\n' +
            '原料 1 2 <= 80';
        } else {
          input.value = LPC.parser.SAMPLE_TEXTS[key] || '';
        }
        input.focus();
      });
    });

    qs('#nl-parse').addEventListener('click', function () {
      var text = qs('#nl-input').value;
      if (!text.trim()) {
        toast('請先輸入問題描述', 'error');
        return;
      }
      runRuleParse(text);
      state.nlShown = 'rules';
      renderNlResult();
      revealNlResult();
      var parsed = state.nlResults.rules;
      toast(parsed && parsed.ok ? '解析完成，請在右邊核對結果' : '解析完成，但有資訊需要補充', parsed && parsed.ok ? undefined : 'error');
    });

    qs('#nl-ai').addEventListener('click', function () {
      runAiParse();
    });
    qs('#nl-ai-toggle').addEventListener('click', function () {
      toggleAiSettings();
    });
    qs('#nl-ai-provider').addEventListener('change', function () {
      fillAiProvider(qs('#nl-ai-provider').value);
    });
    qs('#nl-ai-save').addEventListener('click', function () {
      var settings = LPC.ai.saveSettings({
        provider: qs('#nl-ai-provider').value,
        key: qs('#nl-ai-key').value,
        model: qs('#nl-ai-model').value,
        remember: qs('#nl-ai-remember').checked
      });
      toggleAiSettings(false);
      renderAiStatus();
      toast(settings.key ? 'AI 設定已儲存' : '已儲存（尚未填金鑰）');
    });
    qs('#nl-ai-clear').addEventListener('click', function () {
      LPC.ai.clearSettings();
      qs('#nl-ai-key').value = '';
      qs('#nl-ai-remember').checked = false;
      renderAiStatus();
      toast('已清除金鑰');
    });
    renderAiStatus();
    bindNlChat();
  }

  /** 讓使用者看得到結果：捲到結果頂端；窄螢幕（上下排列）時捲到結果區 */
  function revealNlResult() {
    var body = qs('#nl-pane-body');
    if (body) {
      body.scrollTop = 0;
    }
    var pane = qs('#nl-pane');
    if (pane && global.matchMedia && global.matchMedia('(max-width: 900px)').matches && pane.scrollIntoView) {
      pane.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    var section = qs('#nl-result-section');
    if (section) {
      section.classList.remove('is-fresh');
      void section.offsetWidth;
      section.classList.add('is-fresh');
    }
  }

  function runRuleParse(text) {
    /* 題目改過後，舊的 AI 結果與對話就不再對應，捨棄避免誤套用 */
    if (state.nlResults.ai && state.nlAiText !== text) {
      state.nlResults.ai = null;
    }
    if (state.nlText && state.nlText !== text) {
      state.nlChat.messages = [];
    }
    state.nlText = text;
    state.nlResults.rules = LPC.parser.parse(text);
    state.nlAiError = '';
  }

  function toggleAiSettings(force) {
    var box = qs('#nl-ai-settings');
    var open = force === undefined ? box.hidden : force;
    box.hidden = !open;
    qs('#nl-ai-toggle').setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) {
      var settings = LPC.ai.getSettings();
      qs('#nl-ai-provider').innerHTML = Object.keys(LPC.ai.PROVIDERS)
        .map(function (id) {
          return '<option value="' + id + '"' + (id === settings.provider ? ' selected' : '') + '>' + escapeHTML(LPC.ai.PROVIDERS[id].label) + '</option>';
        })
        .join('');
      fillAiProvider(settings.provider);
      qs('#nl-ai-remember').checked = settings.remember;
      qs('#nl-ai-key').focus();
    }
  }

  /** 依選定的 AI 服務帶入它自己的金鑰、模型清單與申請說明 */
  function fillAiProvider(providerId) {
    var provider = LPC.ai.PROVIDERS[providerId];
    var settings = LPC.ai.getSettings(providerId);
    var models = provider.models.slice();
    if (!models.some(function (item) {
      return item.id === settings.model;
    })) {
      models.push({ id: settings.model, name: settings.model, note: '自訂' });
    }
    qs('#nl-ai-model').innerHTML = models
      .map(function (item) {
        return '<option value="' + escapeHTML(item.id) + '"' + (item.id === settings.model ? ' selected' : '') + '>' +
          escapeHTML(item.name + '　' + item.note) + '</option>';
      })
      .join('');
    var keyInput = qs('#nl-ai-key');
    keyInput.value = settings.key;
    keyInput.placeholder = provider.keyPlaceholder;
    qs('#nl-ai-provider-note').innerHTML =
      '金鑰申請：<a href="' + provider.keyLink + '" target="_blank" rel="noopener">' + escapeHTML(provider.keyLinkText) + '</a>。' +
      escapeHTML(provider.priceNote);
  }

  function renderAiStatus() {
    var status = qs('#nl-ai-status');
    var button = qs('#nl-ai');
    if (!status || !button) {
      return;
    }
    if (state.nlAiBusy) {
      button.disabled = true;
      button.textContent = 'AI 讀題目中…';
      status.textContent = '正在等待 ' + LPC.ai.PROVIDERS[LPC.ai.getSettings().provider].name + ' 回應（約 5～20 秒）';
      return;
    }
    button.disabled = false;
    button.textContent = '用 AI 讀題目';
    var settings = LPC.ai.getSettings();
    status.textContent = LPC.ai.isConfigured()
      ? 'AI 已設定：' + LPC.ai.PROVIDERS[settings.provider].name + ' · ' + settings.model + '（金鑰 ' + LPC.ai.maskKey(settings.key) + '）'
      : '讀不懂時可以改用 AI，或改到「自己填數字」';
  }

  function runAiParse() {
    var text = qs('#nl-input').value;
    if (state.nlAiBusy) {
      return;
    }
    if (!text.trim()) {
      toast('請先輸入問題描述', 'error');
      return;
    }
    if (!LPC.ai.isConfigured()) {
      toggleAiSettings(true);
      toast('請先貼上 API 金鑰', 'error');
      return;
    }
    if (!state.nlResults.rules || state.nlText !== text) {
      runRuleParse(text);
    }
    state.nlAiBusy = true;
    state.nlAiError = '';
    renderAiStatus();
    renderNlResult();
    LPC.ai
      .parse(text)
      .then(function (result) {
        state.nlResults.ai = LPC.ai.crossCheck(result, state.nlResults.rules);
        state.nlAiText = text;
        state.nlShown = 'ai';
        toast(result.ok ? 'AI 解析完成' : 'AI 回傳的模型未通過檢查', result.ok ? undefined : 'error');
      })
      .catch(function (error) {
        state.nlAiError = error && error.message ? error.message : 'AI 解析失敗';
        toast('AI 解析失敗', 'error');
      })
      .then(function () {
        state.nlAiBusy = false;
        renderAiStatus();
        renderNlResult();
        revealNlResult();
      });
  }

  /* ---------------- 文字建模：多輪對話 ---------------- */

  function renderNlChat() {
    var box = qs('#nl-chat');
    if (!box) {
      return;
    }
    var chat = state.nlChat;
    var hasResult = Boolean(state.nlResults.rules || state.nlResults.ai);
    box.hidden = !hasResult && !chat.messages.length;
    qs('#nl-chat-clear').hidden = !chat.messages.length;
    qs('#nl-chat-suggest').hidden = chat.messages.length > 0;
    var send = qs('#nl-chat-send');
    send.disabled = chat.busy;
    send.textContent = chat.busy ? '回覆中…' : '送出';
    var log = qs('#nl-chat-log');
    log.innerHTML =
      chat.messages
        .map(function (message) {
          if (message.role === 'user') {
            return '<div class="chat-msg is-user"><div class="chat-bubble">' + escapeHTML(message.text) + '</div></div>';
          }
          if (message.role === 'error') {
            return '<div class="chat-msg is-ai"><div class="chat-bubble is-error">' + escapeHTML(message.text) + '</div></div>';
          }
          var extra = '';
          if (message.proposal) {
            var items = message.changes.length ? message.changes : message.aiSummary;
            extra =
              '<div class="chat-proposal' + (message.status ? ' is-' + message.status : '') + '">' +
              '<div class="chat-proposal-title">AI 建議的修改</div>' +
              (items.length
                ? '<ul>' + items.map(function (item) {
                    return '<li>' + escapeHTML(item) + '</li>';
                  }).join('') + '</ul>'
                : '<p class="muted">修改後的模型和目前相同。</p>') +
              (message.status === 'applied'
                ? '<div class="chat-proposal-state">✓ 已套用，上方的解析結果已更新</div>'
                : message.status === 'dismissed'
                ? '<div class="chat-proposal-state">已略過</div>'
                : '<div class="chat-proposal-actions">' +
                  '<button type="button" class="btn btn-primary btn-small" data-chat-apply="' + message.id + '">套用</button>' +
                  '<button type="button" class="btn btn-quiet btn-small" data-chat-dismiss="' + message.id + '">不套用</button></div>') +
              '</div>';
          } else if (message.rejected) {
            extra =
              '<div class="chat-proposal is-rejected"><div class="chat-proposal-title">AI 提出的修改沒有通過本機檢查，因此不提供套用</div><ul>' +
              message.rejected.map(function (item) {
                return '<li>' + escapeHTML(item) + '</li>';
              }).join('') + '</ul></div>';
          }
          return '<div class="chat-msg is-ai"><div class="chat-bubble">' + escapeHTML(message.text) + '</div>' + extra + '</div>';
        })
        .join('') +
      (chat.busy ? '<div class="chat-msg is-ai"><div class="chat-bubble is-typing"><span class="ai-spinner" aria-hidden="true"></span>AI 思考中…</div></div>' : '');
    log.scrollTop = log.scrollHeight;
  }

  /** 給 AI 的對話紀錄：助理的回覆附上它提出的修改與使用者的決定，讓下一輪知道狀態 */
  function chatHistory() {
    return state.nlChat.messages
      .filter(function (message) {
        return message.role === 'user' || message.role === 'assistant';
      })
      .map(function (message) {
        if (message.role === 'user') {
          return { role: 'user', text: message.text };
        }
        var note = '';
        if (message.proposal) {
          var list = (message.changes.length ? message.changes : message.aiSummary).join('；');
          note = '\n（我提出的修改：' + list + '；使用者' +
            (message.status === 'applied' ? '已套用' : message.status === 'dismissed' ? '沒有套用' : '尚未決定') + '）';
        }
        return { role: 'assistant', text: message.text + note };
      });
  }

  function sendChat(text) {
    var message = String(text || '').trim();
    var chat = state.nlChat;
    if (!message || chat.busy) {
      return;
    }
    if (!LPC.ai.isConfigured()) {
      toggleAiSettings(true);
      toast('請先在「AI 設定」貼上 API 金鑰', 'error');
      return;
    }
    var history = chatHistory();
    chat.messages.push({ id: chat.nextId++, role: 'user', text: message });
    chat.busy = true;
    qs('#nl-chat-input').value = '';
    renderNlChat();
    qs('#nl-chat-form').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    LPC.ai
      .chat(message, history, { problem: state.nlText || qs('#nl-input').value, current: state.nlResult })
      .then(function (reply) {
        chat.messages.push({
          id: chat.nextId++,
          role: 'assistant',
          text: reply.reply,
          proposal: reply.proposal,
          changes: reply.changes,
          aiSummary: reply.aiSummary,
          rejected: reply.rejected,
          status: ''
        });
      })
      .catch(function (error) {
        chat.messages.push({ id: chat.nextId++, role: 'error', text: error && error.message ? error.message : 'AI 回覆失敗' });
      })
      .then(function () {
        chat.busy = false;
        renderNlChat();
        var last = qs('#nl-chat-log').lastElementChild;
        if (last && last.scrollIntoView) {
          last.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
      });
  }

  function applyChatProposal(id) {
    var message = state.nlChat.messages.filter(function (item) {
      return item.id === id;
    })[0];
    if (!message || !message.proposal) {
      return;
    }
    var proposal = message.proposal;
    proposal.findings[0] = { label: '解析方式', value: 'AI 對話修改後的模型' };
    proposal.confidence = Math.max(proposal.confidence || 0, 0.9);
    state.nlResults.ai = proposal;
    state.nlAiText = state.nlText;
    state.nlShown = 'ai';
    message.status = 'applied';
    renderNlResult();
    toast('已套用 AI 的修改，核對後按「算出答案」');
  }

  function bindNlChat() {
    var form = qs('#nl-chat-form');
    if (!form) {
      return;
    }
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      sendChat(qs('#nl-chat-input').value);
    });
    qs('#nl-chat-input').addEventListener('keydown', function (event) {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        sendChat(qs('#nl-chat-input').value);
      }
    });
    qs('#nl-chat-clear').addEventListener('click', function () {
      state.nlChat.messages = [];
      renderNlChat();
    });
    qs('#nl-chat').addEventListener('click', function (event) {
      var target = event.target;
      var button;
      if ((button = target.closest('[data-chat-suggest]'))) {
        sendChat(button.getAttribute('data-chat-suggest'));
        return;
      }
      if ((button = target.closest('[data-chat-apply]'))) {
        applyChatProposal(Number(button.getAttribute('data-chat-apply')));
        renderNlChat();
        return;
      }
      if ((button = target.closest('[data-chat-dismiss]'))) {
        var id = Number(button.getAttribute('data-chat-dismiss'));
        state.nlChat.messages.forEach(function (item) {
          if (item.id === id) {
            item.status = 'dismissed';
          }
        });
        renderNlChat();
      }
    });
  }

  function confidenceText(result) {
    return Math.round(((result && result.confidence) || 0) * 100) + '%';
  }

  function renderNlCompare() {
    var rules = state.nlResults.rules;
    var aiResult = state.nlResults.ai;
    var parts = [];
    if (state.nlAiBusy) {
      parts.push('<div class="callout ai-busy"><span class="ai-spinner" aria-hidden="true"></span>AI 解析中，完成後會自動顯示，可與規則解析切換比較。</div>');
    }
    if (state.nlAiError) {
      parts.push('<div class="callout is-error"><div class="callout-title">AI 解析失敗</div>' + escapeHTML(state.nlAiError) +
        '<div class="ai-error-note">下方仍是離線規則引擎的結果。</div></div>');
    }
    if (rules && aiResult) {
      var same = rules.model && aiResult.model && LPC.ai.sameModel(rules.model, aiResult.model);
      parts.push(
        '<div class="nl-compare">' +
        '<div class="segmented" role="radiogroup" aria-label="切換解析結果">' +
        '<button type="button" role="radio" data-nl-show="rules" aria-checked="' + (state.nlShown === 'rules') + '">規則解析 ' + confidenceText(rules) + '</button>' +
        '<button type="button" role="radio" data-nl-show="ai" aria-checked="' + (state.nlShown === 'ai') + '">AI 解析 ' + confidenceText(aiResult) + '</button>' +
        '</div>' +
        '<span class="nl-compare-note' + (same ? ' is-same' : '') + '">' +
        (same ? '✓ 兩種解析得到完全相同的模型' : !rules.model || !aiResult.model ? '其中一種解析沒有產生模型' : '兩種解析的模型不同，請切換比較後再套用') +
        '</span></div>'
      );
    } else if (rules && !aiResult && !state.nlAiBusy && rules.mode !== 'shorthand' && rules.mode !== 'algebraic' && (rules.confidence || 0) < 0.8) {
      parts.push(
        '<div class="callout ai-hint"><div class="callout-title">規則引擎沒什麼把握</div>' +
        '這類題目可以試試「用 AI 讀題目」，由 AI 讀懂題目後再交給本機求解器計算（Google Gemini 有免費額度）。' +
        '<div class="step-actions"><button type="button" class="btn btn-outline btn-small" data-nl-ai-run>' +
        (LPC.ai.isConfigured() ? '改用 AI 解析' : '設定 AI 解析') + '</button></div></div>'
      );
    }
    return parts.join('');
  }

  function renderNlResult() {
    renderNlChat();
    var section = qs('#nl-result-section');
    var shown = state.nlResults[state.nlShown] || state.nlResults.rules || state.nlResults.ai;
    state.nlResult = shown;
    var empty = qs('#nl-empty');
    var title = qs('#nl-pane-title');
    if (!state.nlResult) {
      section.hidden = true;
      if (empty) {
        empty.hidden = false;
      }
      if (title) {
        title.textContent = state.nlAiBusy ? 'AI 讀題目中…' : '還沒有題目';
      }
      qs('#nl-confidence').innerHTML = '';
      if (state.nlAiBusy) {
        section.hidden = false;
        qs('#nl-result').innerHTML = renderNlCompare();
        if (empty) {
          empty.hidden = true;
        }
      }
      return;
    }
    section.hidden = false;
    if (empty) {
      empty.hidden = true;
    }
    var result = state.nlResult;
    if (title) {
      title.textContent = !result.model
        ? '這題讀不懂'
        : result.mode === 'network'
        ? '讀好了：路線／流量題'
        : '讀好了：要算' + (result.model.sense === 'max' ? '最多' : '最少') + '，' + result.model.varNames.length + ' 個項目、' +
          result.model.constraints.length + ' 個限制';
    }
    var confidence = Math.round((result.confidence || 0) * 100);
    qs('#nl-confidence').innerHTML =
      '<span class="confidence-bar"><span>讀題把握度 ' + confidence + '%</span>' +
      '<span class="confidence-track"><span class="confidence-fill' +
      (confidence < 70 ? ' is-low' : '') + '" style="width:' + confidence + '%"></span></span></span>';

    var findings = (result.findings || [])
      .map(function (finding) {
        return (
          '<div class="parse-finding"><div class="k">' + escapeHTML(finding.label) + '</div>' +
          '<div class="v">' + escapeHTML(String(finding.value)) + '</div></div>'
        );
      })
      .join('');

    var warnings = (result.warnings || []).length
      ? '<div class="callout is-warn"><div class="callout-title">需要人工確認</div><ul style="margin:6px 0 0;padding-left:20px">' +
        result.warnings
          .map(function (warning) {
            return '<li>' + escapeHTML(warning) + '</li>';
          })
          .join('') +
        '</ul></div>'
      : '';

    var preview = result.model
      ? '<div class="section-divider">解析出的模型</div><div class="model-sheet"><div class="mathblock">' +
        modelLib.modelHTML(result.model) +
        '</div></div>'
      : '';

    var rawAI = result.mode === 'ai' && result.raw
      ? '<details class="ai-raw"><summary>AI 原始回應（除錯用）</summary><pre>' +
        escapeHTML(JSON.stringify(result.raw, null, 2)) + '</pre></details>'
      : '';

    /* 新手最需要的是下一步：把「算出答案」放在最上面，讀到的內容放在下面讓人核對 */
    var primaryActions = result.model
      ? '<div class="nl-go">' +
        (result.network
          ? '<button type="button" class="btn btn-primary btn-large" id="nl-open-network">算出答案（含網路圖）</button>'
          : '') +
        '<button type="button" class="btn ' + (result.network ? 'btn-outline' : 'btn-primary btn-large') + '" id="nl-apply">' +
        (result.network ? '送到「自己填數字」' : '算出答案') + '</button>' +
        '<span class="nl-go-note">先對一下下面讀到的數字；讀錯的地方，算完後可以在「自己填數字」修改。</span>' +
        '</div>'
      : '';

    qs('#nl-result').innerHTML =
      renderNlCompare() +
      primaryActions +
      '<div class="section-divider">系統讀到的內容</div>' +
      '<div class="parse-findings">' + findings + '</div>' +
      warnings +
      rawAI +
      preview +
      (result.model
        ? '<div class="step-actions" style="margin-top:16px">' +
          '<button type="button" class="btn btn-quiet" id="nl-copy">複製模型文字</button>' +
          '</div>' +
          '<p style="font-size:12px;color:var(--ink-3);margin-top:8px">' +
          (result.mode === 'network'
            ? '網路題型：每行一條弧線，例如「1→2 21」「(1,2) 21」「Ohio→Indiana 16」；雙向寫「1↔2 6/0」（正向／反向）。轉運問題再加「供應：…」「需求：…」兩行。'
            : result.mode === 'ai'
            ? 'AI 解析：AI 只負責把題目轉成模型，數值仍由本機的精確求解器計算。AI 可能誤解題意，套用前請核對上面的限制式。'
            : result.mode === 'algebraic'
            ? '數學式格式：第一行寫「max z = 3x1 + 5x2」或「min 2x + 3y」，其餘每行一條限制式（可加「名稱:」），也可寫「x1, x2 >= 0」「x1, x2 integer」「x free」。'
            : result.mode === 'shorthand'
            ? '速記格式：第一行為 max／min，第二行為「目標名稱 + 各變數係數」，其餘每行為「名稱 + 係數 + 關係符號 + 右端值」。'
            : '自然語言解析為規則式推論，僅抽取常見句型；若數值有誤，套用後可直接在左側表單修改。') +
          '</p>'
        : '');

    qsa('#nl-result [data-nl-show]').forEach(function (button) {
      button.addEventListener('click', function () {
        state.nlShown = button.getAttribute('data-nl-show');
        renderNlResult();
      });
    });
    var aiRun = qs('#nl-result [data-nl-ai-run]');
    if (aiRun) {
      aiRun.addEventListener('click', function () {
        runAiParse();
      });
    }
    var openNetwork = qs('#nl-open-network');
    if (openNetwork) {
      openNetwork.addEventListener('click', function () {
        switchMode('network');
        if (LPC.networkUI) {
          LPC.networkUI.load(result.network);
        }
        toast('已在網路模型分頁開啟');
      });
    }
    var applyButton = qs('#nl-apply');
    if (applyButton) {
      applyButton.addEventListener('click', function () {
        state.model = result.model;
        state.source = { kind: 'text', label: result.mode === 'ai' ? '由貼上的題目建立（AI 讀題）' : '由貼上的題目建立' };
        renderInputs();
        renderSourceBanner();
        solveNow();
        switchMode('model');
        activateView('solution');
        var resultPane = qs('.pane-result');
        if (resultPane) {
          resultPane.scrollTop = 0;
          /* 手機上左右兩欄會上下排，直接捲到答案 */
          if (window.matchMedia && window.matchMedia('(max-width: 900px)').matches && resultPane.scrollIntoView) {
            resultPane.scrollIntoView({ block: 'start' });
          }
        }
        toast('答案算好了');
      });
    }
    var copyButton = qs('#nl-copy');
    if (copyButton) {
      copyButton.addEventListener('click', function () {
        copyText(modelLib.modelText(result.model)).then(function () {
          toast('模型文字已複製');
        });
      });
    }
  }

  /* --------------------------------------------------------------------- */
  /* 鍵盤                                                                  */
  /* --------------------------------------------------------------------- */

  function bindKeyboard() {
    document.addEventListener('keydown', function (event) {
      var target = event.target;
      var typing = target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);

      if (event.key === 'Escape') {
        if (!qs('#dialog-backdrop').hidden) {
          closeDialog();
        }
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        if (state.mode === 'goal' && LPC.goalUI) {
          LPC.goalUI.solve(true);
          return;
        }
        if (state.mode === 'network' && LPC.networkUI) {
          LPC.networkUI.solve(true);
          return;
        }
        solveNow();
        toast('已重新求解');
        return;
      }
      if (typing) {
        return;
      }
      if (event.key === '?') {
        event.preventDefault();
        openHelpDialog();
        return;
      }
      if (event.key === 'e' || event.key === 'E') {
        openExamplesDialog();
        return;
      }
      if (event.key === 't' || event.key === 'T') {
        toggleTheme();
        return;
      }
      var index = Number(event.key);
      if (index >= 1 && index <= 6) {
        var buttons = qsa('.result-tabs [data-view]').filter(function (button) {
          return !button.hidden;
        });
        if (buttons[index - 1]) {
          activateView(buttons[index - 1].getAttribute('data-view'));
        }
      }
    });

    global.addEventListener('afterprint', function () {
      qs('#print-report').innerHTML = '';
      qs('#print-report').setAttribute('aria-hidden', 'true');
    });
  }

  /* --------------------------------------------------------------------- */

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  LPC.app = {
    state: state,
    solveNow: solveNow,
    renderInputs: renderInputs,
    loadModel: loadModel,
    switchMode: switchMode
  };

  /* 供「目標規劃」分頁（goalui.js）共用的小工具 */
  LPC.util = {
    toast: toast,
    copyText: copyText,
    download: download
  };
})(typeof window !== 'undefined' ? window : globalThis);
