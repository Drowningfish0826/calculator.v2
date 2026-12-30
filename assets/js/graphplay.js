/* ============================================================================
 * graphplay.js — 最佳解頁上方的「互動圖解」
 * ----------------------------------------------------------------------------
 * 兩個變數：直接畫 XY 圖。三個以上：使用者選兩個變數當 X、Y 軸，
 * 其他變數固定在（試算）最佳解的值，畫出通過最佳解的「切面」。
 * 使用者可以拖曳圖上的限制式直線把它平移（等於改變右端值 b），
 * 可行區域與最佳解會即時重算。這只是「試算」：左邊的模型不會被改動，
 * 按「套用到模型」才會寫回；按「還原」回到原本的模型。
 * ==========================================================================*/
(function (global) {
  'use strict';

  var LPC = (global.LPC = global.LPC || {});
  var modelLib = LPC.model;
  /** 格式化數字（接受字串、數字或分數） */
  function fmt(value, options) {
    try {
      return modelLib.fmt(LPC.Frac.coerce(value), options);
    } catch (error) {
      return String(value);
    }
  }
  var fmtGrouped = modelLib.fmtGrouped;
  var esc = modelLib.escapeHTML;

  /* --------------------------------------------------------------------- */
  /* 純計算（可在 node 測試）                                               */
  /* --------------------------------------------------------------------- */

  function toNumber(value) {
    try {
      return LPC.Frac.coerce(value).toNumber();
    } catch (error) {
      return NaN;
    }
  }

  /** 拖曳時右端值的最小刻度：120 → 1、3000 → 10、80 → 0.1（原值不是整數時再細一點） */
  function snapStep(value) {
    var magnitude = Math.abs(toNumber(value));
    if (!isFinite(magnitude) || magnitude === 0) {
      return 1;
    }
    var step = Math.pow(10, Math.floor(Math.log10(magnitude / 100)));
    var isInteger = /^-?\d+$/.test(String(value).trim());
    if (isInteger) {
      step = Math.max(magnitude >= 10 ? 1 : 0.1, step);
    }
    return Math.max(step, 0.001);
  }

  /** －／＋ 按鈕一次加減多少：原值是整數時至少 1，大的數字一次 5 格 */
  function buttonStep(value) {
    var size = snapStep(value) * (Math.abs(toNumber(value)) >= 50 ? 5 : 1);
    return /^-?\d+$/.test(String(value).trim()) ? Math.max(1, size) : size;
  }

  /** 把數字照刻度取整，並轉成不帶浮點誤差的字串 */
  function snapText(number, step) {
    var snapped = Math.round(number / step) * step;
    var decimals = Math.max(0, -Math.floor(Math.log10(step)));
    var text = snapped.toFixed(decimals);
    if (text.indexOf('.') >= 0) {
      text = text.replace(/0+$/, '').replace(/\.$/, '');
    }
    return text === '-0' ? '0' : text;
  }

  /** 預設的兩個座標軸：優先選最佳解中不為 0 的變數，不夠再依序補 */
  function defaultAxes(model, result) {
    var count = model.varNames.length;
    var picked = [];
    if (result && result.x) {
      for (var index = 0; index < count && picked.length < 2; index += 1) {
        if (Math.abs(toNumber(result.x[index])) > 1e-9) {
          picked.push(index);
        }
      }
    }
    for (var next = 0; next < count && picked.length < 2; next += 1) {
      if (picked.indexOf(next) < 0) {
        picked.push(next);
      }
    }
    return picked.sort(function (left, right) {
      return left - right;
    });
  }

  function variableLabel(model, index) {
    var labels = (model.meta && model.meta.variableLabels) || [];
    return labels[index] || model.varNames[index];
  }

  /** 其他變數（不是座標軸的）乘上固定值後的總和：Σ a_k·v_k */
  function fixedPart(constraint, axes, fixed) {
    var total = 0;
    constraint.a.forEach(function (value, index) {
      if (axes.indexOf(index) < 0) {
        total += toNumber(value) * (fixed[index] || 0);
      }
    });
    return total;
  }

  /**
   * 切面模型：只留座標軸的兩個變數，其他變數固定成 fixed 的值並移到右邊。
   * 限制式的順序不變（序號與原模型一一對應）。兩個變數時就是原模型。
   */
  function sliceModel(model, axes, fixed) {
    var i = axes[0];
    var j = axes[1];
    var copy = modelLib.clone(model);
    copy.varNames = [variableLabel(model, i), variableLabel(model, j)];
    copy.c = [model.c[i], model.c[j]];
    copy.integer = [Boolean(model.integer[i]), Boolean(model.integer[j])];
    copy.binary = [Boolean(model.binary[i]), Boolean(model.binary[j])];
    if (copy.meta) {
      copy.meta.variableLabels = copy.varNames.slice();
    }
    copy.constraints = model.constraints.map(function (constraint) {
      var rest = model.varNames.length > 2 ? fixedPart(constraint, axes, fixed || []) : 0;
      return {
        a: [constraint.a[i], constraint.a[j]],
        op: constraint.op,
        b: rest ? String(toNumber(constraint.b) - rest) : constraint.b,
        label: constraint.label
      };
    });
    return copy;
  }

  /** 把完整的求解結果投影到兩個座標軸 */
  function sliceResult(result, axes) {
    if (!result || result.status !== 'optimal') {
      return result;
    }
    return { status: result.status, x: [result.x[axes[0]], result.x[axes[1]]], z: result.z, constraints: result.constraints || [] };
  }

  /** 讓限制式通過圖上的點 (x, y) 的新右端值（其他變數取 fixed 的值） */
  function rhsThroughPoint(constraint, x, y, axes, fixed) {
    var use = axes || [0, 1];
    return toNumber(constraint.a[use[0]]) * x + toNumber(constraint.a[use[1]]) * y + (axes ? fixedPart(constraint, use, fixed || []) : 0);
  }

  /** 這條限制式在切面上是不是一條線（兩個座標軸的係數不全為 0） */
  function onSlice(constraint, axes) {
    return toNumber(constraint.a[axes[0]]) !== 0 || toNumber(constraint.a[axes[1]]) !== 0;
  }

  /** 套用試算的右端值（overrides：{ 限制式序號: 新的 b }），不改動原模型 */
  function trialModel(model, overrides) {
    var copy = modelLib.clone(model);
    Object.keys(overrides || {}).forEach(function (key) {
      if (copy.constraints[key]) {
        copy.constraints[key].b = String(overrides[key]);
      }
    });
    return copy;
  }

  function solveModel(model) {
    var input = modelLib.toSolverInput(model);
    var needsInteger = input.integer.some(Boolean) || input.binary.some(Boolean);
    try {
      return needsInteger
        ? LPC.solver.solveInteger(input, { record: false, nodeLimit: 3000 })
        : LPC.solver.solveLP(input, { record: false, checkAlternative: false });
    } catch (error) {
      return { status: 'error', message: error.message };
    }
  }

  /** 列出試算改了哪些右端值（與原值相同的不算） */
  function changes(model, overrides) {
    return Object.keys(overrides || {})
      .map(Number)
      .sort(function (left, right) {
        return left - right;
      })
      .filter(function (index) {
        var constraint = model.constraints[index];
        return constraint && toNumber(constraint.b) !== toNumber(overrides[index]);
      })
      .map(function (index) {
        var constraint = model.constraints[index];
        return { index: index, label: constraint.label || '限制式 ' + (index + 1), from: constraint.b, to: String(overrides[index]) };
      });
  }

  /** 試算用的固定視窗：比原本大一些，讓直線可以往外拖 */
  function playWindow(model, result) {
    var base = LPC.graph.computeWindow(model, result);
    var spanX = base.xMax - base.xMin;
    var spanY = base.yMax - base.yMin;
    return { xMin: base.xMin, xMax: base.xMax + spanX * 0.35, yMin: base.yMin, yMax: base.yMax + spanY * 0.35 };
  }

  /* --------------------------------------------------------------------- */
  /* 介面                                                                  */
  /* --------------------------------------------------------------------- */

  function canShow(model, result) {
    return Boolean(model && model.varNames.length >= 2 && result && result.status === 'optimal' && LPC.graph);
  }

  function html() {
    return (
      '<section class="play" id="graph-play" aria-label="互動圖解">' +
      '<div class="play-head"><h3 class="play-title">圖解</h3>' +
      '<span class="play-hint">拖曳限制式的線可以平移它（試算，不會改動左邊的模型）</span></div>' +
      '<div class="play-axes" data-play-axes hidden></div>' +
      '<div class="play-body">' +
      '<div class="play-frame" data-play-frame></div>' +
      '<div class="play-side">' +
      '<div class="play-readout" data-play-readout aria-live="polite"></div>' +
      '<div class="play-rows" data-play-rows></div>' +
      '<div class="play-actions">' +
      '<button type="button" class="btn btn-primary btn-small" data-play-apply disabled>套用到模型</button>' +
      '<button type="button" class="btn btn-quiet btn-small" data-play-reset disabled>還原</button>' +
      '</div></div></div>' +
      '<div class="play-legend">' +
      '<span><i class="play-key is-region"></i>可行區域</span>' +
      '<span><i class="play-key is-line"></i>限制（可拖曳）</span>' +
      '<span><i class="play-key is-binding"></i>瓶頸（剛好用完）</span>' +
      '<span><i class="play-key is-point"></i>最佳解</span>' +
      '</div>' +
      '</section>'
    );
  }

  function numbersOf(result, count) {
    var out = [];
    for (var index = 0; index < count; index += 1) {
      out.push(result && result.x ? toNumber(result.x[index]) : 0);
    }
    return out;
  }

  function bind(root, options) {
    if (!root) {
      return null;
    }
    var model = options.model;
    var original = options.result;
    var count = model.varNames.length;
    var many = count > 2;
    var view = {
      overrides: {},
      axes: defaultAxes(model, original),
      fixed: numbersOf(original, count),
      window: null,
      drag: null,
      frame: 0,
      plot: null
    };
    var frameHost = root.querySelector('[data-play-frame]');
    var readout = root.querySelector('[data-play-readout]');
    var rowsHost = root.querySelector('[data-play-rows]');
    var axesHost = root.querySelector('[data-play-axes]');
    var applyButton = root.querySelector('[data-play-apply]');
    var resetButton = root.querySelector('[data-play-reset]');
    var unit = (model.meta && model.meta.objectiveUnit) || '';

    function resetWindow() {
      view.window = playWindow(sliceModel(model, view.axes, view.fixed), sliceResult(original, view.axes));
    }
    resetWindow();

    function currentB(index) {
      return view.overrides[index] !== undefined ? String(view.overrides[index]) : model.constraints[index].b;
    }

    function renderAxes() {
      if (!many || !axesHost) {
        return;
      }
      axesHost.hidden = false;
      var options = function (selected, other) {
        return model.varNames
          .map(function (name, index) {
            return '<option value="' + index + '"' + (index === selected ? ' selected' : '') + (index === other ? ' disabled' : '') + '>' +
              esc(variableLabel(model, index)) + '</option>';
          })
          .join('');
      };
      axesHost.innerHTML =
        '<label class="play-axis">X 軸 <select class="select" data-play-axis="0">' + options(view.axes[0], view.axes[1]) + '</select></label>' +
        '<label class="play-axis">Y 軸 <select class="select" data-play-axis="1">' + options(view.axes[1], view.axes[0]) + '</select></label>' +
        '<span class="play-fixed" data-play-fixed></span>';
    }

    function renderFixed() {
      var host = axesHost && axesHost.querySelector('[data-play-fixed]');
      if (!host) {
        return;
      }
      var others = [];
      for (var index = 0; index < count; index += 1) {
        if (view.axes.indexOf(index) < 0) {
          others.push(esc(variableLabel(model, index)) + ' = ' + esc(fmt(view.fixed[index], { digits: 3 })));
        }
      }
      host.innerHTML = '其他變數固定在' + (view.drag ? '拖曳前的' : '') + '最佳解：' + others.join('、');
    }

    function draw() {
      view.frame = 0;
      var trial = trialModel(model, view.overrides);
      var result = solveModel(trial);
      /* 拖曳中固定值不動，線才會跟著滑鼠；放開後切面再移到新的最佳解 */
      if (!view.drag && result.status === 'optimal') {
        view.fixed = numbersOf(result, count);
      }
      var rendered = LPC.graph.render({
        model: sliceModel(trial, view.axes, view.fixed),
        result: sliceResult(result, view.axes),
        window: view.window,
        draggable: true,
        showIntegers: true
      });
      view.plot = rendered.plot;
      frameHost.innerHTML = rendered.svg;
      renderFixed();
      var edited = changes(model, view.overrides);

      var text;
      if (result.status === 'optimal') {
        var delta = toNumber(result.z) - toNumber(original.z);
        var deltaText = Math.abs(delta) < 1e-9 ? '不變' : (delta > 0 ? '+' : '−') + fmtGrouped(Math.abs(delta));
        text =
          '<div class="play-z"><span class="play-z-label">' + (edited.length ? '試算 Z*' : '最佳值 Z*') + '</span>' +
          '<span class="play-z-value">' + fmtGrouped(result.z) + (unit ? ' <small>' + esc(unit) + '</small>' : '') + '</span>' +
          (edited.length ? '<span class="play-delta' + (delta > 0 ? ' is-up' : delta < 0 ? ' is-down' : '') + '">原本 ' + fmtGrouped(original.z) + '（' + deltaText + '）</span>' : '') +
          '</div>' +
          (many
            ? '<div class="play-point">最佳解：' + model.varNames.map(function (name, index) {
                return esc(variableLabel(model, index)) + ' = ' + esc(fmt(result.x[index], { digits: 3 }));
              }).join('、') + '</div>'
            : '<div class="play-point">最佳解 (' + esc(variableLabel(model, 0)) + ', ' + esc(variableLabel(model, 1)) + ') = (' +
              fmt(result.x[0], { digits: 3 }) + ', ' + fmt(result.x[1], { digits: 3 }) + ')</div>');
      } else if (result.status === 'infeasible') {
        text = '<div class="play-z"><span class="play-z-label">試算結果</span><span class="play-z-value is-bad">無可行解</span></div>' +
          '<div class="play-point">限制式互相矛盾，沒有任何點同時滿足。</div>';
      } else if (result.status === 'unbounded') {
        text = '<div class="play-z"><span class="play-z-label">試算結果</span><span class="play-z-value is-bad">無界</span></div>' +
          '<div class="play-point">可行區域往外延伸，目標值可以無限變好。</div>';
      } else {
        text = '<div class="play-point">' + esc(result.message || '無法求解') + '</div>';
      }
      readout.innerHTML = text;

      rowsHost.innerHTML = model.constraints
        .map(function (constraint, index) {
          var changed = view.overrides[index] !== undefined && toNumber(view.overrides[index]) !== toNumber(constraint.b);
          var symbol = constraint.op === '<=' ? '≤' : constraint.op === '>=' ? '≥' : '=';
          var hidden = !onSlice(constraint, view.axes);
          return (
            '<div class="play-row' + (changed ? ' is-changed' : '') + '">' +
            '<span class="play-row-label">(' + (index + 1) + ') ' + esc(constraint.label || '限制式 ' + (index + 1)) + ' ' + symbol + '</span>' +
            '<span class="play-row-ctrl">' +
            '<button type="button" class="btn btn-icon play-step" data-play-step="' + index + ':-1" aria-label="減少' + esc(constraint.label || '') + '">−</button>' +
            '<span class="play-row-value">' + esc(fmt(currentB(index), { digits: 3 })) + '</span>' +
            '<button type="button" class="btn btn-icon play-step" data-play-step="' + index + ':1" aria-label="增加' + esc(constraint.label || '') + '">＋</button>' +
            '</span>' +
            (changed ? '<span class="play-row-was">原 ' + esc(fmt(constraint.b, { digits: 3 })) + '</span>' : '') +
            (hidden ? '<span class="play-row-was">不含 X、Y 軸的變數，圖上沒有這條線</span>' : '') +
            '</div>'
          );
        })
        .join('');

      applyButton.disabled = !edited.length;
      resetButton.disabled = !edited.length;
      root.classList.toggle('is-trial', edited.length > 0);
    }

    function schedule() {
      if (!view.frame) {
        view.frame = (global.requestAnimationFrame || function (callback) {
          return setTimeout(callback, 16);
        })(draw);
      }
    }

    function dataPoint(event) {
      var svg = frameHost.querySelector('svg');
      if (!svg || !view.plot || !svg.getScreenCTM) {
        return null;
      }
      var point = svg.createSVGPoint();
      point.x = event.clientX;
      point.y = event.clientY;
      var local = point.matrixTransform(svg.getScreenCTM().inverse());
      var w = view.window;
      var plot = view.plot;
      return {
        x: w.xMin + ((local.x - plot.left) / plot.width) * (w.xMax - w.xMin),
        y: w.yMax - ((local.y - plot.top) / plot.height) * (w.yMax - w.yMin)
      };
    }

    root.addEventListener('pointerdown', function (event) {
      var hit = event.target.closest && event.target.closest('[data-con]');
      if (!hit) {
        return;
      }
      event.preventDefault();
      view.drag = { index: Number(hit.getAttribute('data-con')), pointer: event.pointerId };
      if (root.setPointerCapture) {
        try {
          root.setPointerCapture(event.pointerId);
        } catch (error) {
          /* 忽略 */
        }
      }
      root.classList.add('is-dragging');
    });
    root.addEventListener('pointermove', function (event) {
      if (!view.drag) {
        return;
      }
      var point = dataPoint(event);
      if (!point) {
        return;
      }
      var constraint = model.constraints[view.drag.index];
      var value = snapText(rhsThroughPoint(constraint, point.x, point.y, view.axes, view.fixed), snapStep(constraint.b));
      if (value !== currentB(view.drag.index)) {
        view.overrides[view.drag.index] = value;
        schedule();
      }
    });
    function endDrag() {
      if (view.drag) {
        view.drag = null;
        root.classList.remove('is-dragging');
        if (many) {
          draw();
        }
      }
    }
    root.addEventListener('pointerup', endDrag);
    root.addEventListener('pointercancel', endDrag);

    root.addEventListener('change', function (event) {
      var select = event.target.closest && event.target.closest('[data-play-axis]');
      if (!select) {
        return;
      }
      view.axes[Number(select.getAttribute('data-play-axis'))] = Number(select.value);
      resetWindow();
      renderAxes();
      draw();
    });

    root.addEventListener('click', function (event) {
      var step = event.target.closest('[data-play-step]');
      if (step) {
        var parts = step.getAttribute('data-play-step').split(':');
        var index = Number(parts[0]);
        var constraint = model.constraints[index];
        var size = buttonStep(constraint.b);
        view.overrides[index] = snapText(toNumber(currentB(index)) + Number(parts[1]) * size, snapStep(constraint.b));
        draw();
        return;
      }
      if (event.target.closest('[data-play-reset]')) {
        view.overrides = {};
        draw();
        return;
      }
      if (event.target.closest('[data-play-apply]')) {
        var edited = changes(model, view.overrides);
        if (edited.length && options.onApply) {
          options.onApply(edited);
        }
      }
    });

    renderAxes();
    draw();
    return {
      setOverride: function (index, value) {
        view.overrides[index] = String(value);
        draw();
      },
      setAxes: function (x, y) {
        view.axes = [x, y];
        resetWindow();
        renderAxes();
        draw();
      },
      state: view
    };
  }

  LPC.graphPlay = {
    canShow: canShow,
    html: html,
    bind: bind,
    snapStep: snapStep,
    snapText: snapText,
    buttonStep: buttonStep,
    defaultAxes: defaultAxes,
    sliceModel: sliceModel,
    sliceResult: sliceResult,
    rhsThroughPoint: rhsThroughPoint,
    trialModel: trialModel,
    solveModel: solveModel,
    changes: changes
  };
})(typeof window !== 'undefined' ? window : globalThis);
