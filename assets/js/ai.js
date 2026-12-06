/* ============================================================================
 * ai.js — 文字建模的「AI 解析」（選用功能，使用者自備金鑰：Google Gemini 免費額度或 Claude）
 * ----------------------------------------------------------------------------
 * 分工原則：AI 只負責「讀懂題目、轉成模型」，求解仍交給本機的精確分數求解器。
 *   1. 以 function calling／tool use 強制模型回傳固定格式的 JSON（submit_model 工具）
 *   2. 本機嚴格驗證：數字、長度、關係符號、網路節點……任何一項不合格就不套用
 *   3. 轉成與規則引擎相同的結果格式 { ok, mode, model, network?, findings, warnings, confidence }
 * 金鑰只存在使用者自己的瀏覽器（預設只保留到分頁關閉），不會寫進程式碼或上傳到 GitHub。
 * ==========================================================================*/
(function (global) {
  'use strict';

  var LPC = (global.LPC = global.LPC || {});
  var Frac = LPC.Frac;
  var modelLib = LPC.model;

  var STORAGE_KEY = 'lpc.ai.v2';
  var LEGACY_STORAGE_KEY = 'lpc.ai.v1';
  var TIMEOUT_MS = 60000;

  /* 支援的 AI 服務。Gemini 有免費額度（不用信用卡），所以是預設值 */
  var PROVIDERS = {
    gemini: {
      id: 'gemini',
      name: 'Google Gemini',
      label: 'Google Gemini（有免費額度）',
      keyPlaceholder: 'AIza...',
      keyLink: 'https://aistudio.google.com/apikey',
      keyLinkText: 'Google AI Studio',
      priceNote: '免費額度不用信用卡（Flash-Lite 每天約 500 次、3.8 Flash 約 20 次，以 Google 公告為準）；免費版的題目內容可能被 Google 用來改進模型，請勿輸入機密資料。',
      models: [
        { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite', note: '建議' },
        { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', note: '較準確' },
        { id: 'gemini-3.1-flash-lite', name: 'Gemini 3.1 Flash-Lite', note: '備用' }
      ]
    },
    claude: {
      id: 'claude',
      name: 'Claude',
      label: 'Anthropic Claude（付費）',
      keyPlaceholder: 'sk-ant-...',
      keyLink: 'https://console.anthropic.com/',
      keyLinkText: 'Claude Console',
      priceNote: '依用量計費，每題通常不到台幣 1 元。',
      models: [
        { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', note: '快速便宜・建議' },
        { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', note: '較準確' },
        { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', note: '最強・較貴' }
      ]
    }
  };
  var DEFAULT_PROVIDER = 'gemini';
  var MODELS = PROVIDERS.claude.models;
  var DEFAULT_MODEL = PROVIDERS[DEFAULT_PROVIDER].models[0].id;

  /* --------------------------------------------------------------------- */
  /* 設定（服務、金鑰、模型）：每個服務各自記住自己的金鑰與模型            */
  /* --------------------------------------------------------------------- */

  function freshMemory() {
    return {
      provider: DEFAULT_PROVIDER,
      remember: false,
      gemini: { key: '', model: PROVIDERS.gemini.models[0].id },
      claude: { key: '', model: PROVIDERS.claude.models[0].id }
    };
  }

  var memory = freshMemory();

  function storageFor(remember) {
    try {
      return remember ? global.localStorage : global.sessionStorage;
    } catch (error) {
      return null;
    }
  }

  function providerOf(id) {
    return PROVIDERS[id] ? id : DEFAULT_PROVIDER;
  }

  function loadSettings() {
    memory = freshMemory();
    var stores = [storageFor(true), storageFor(false)];
    for (var index = 0; index < stores.length; index += 1) {
      try {
        var store = stores[index];
        var raw = store && store.getItem(STORAGE_KEY);
        if (raw) {
          var data = JSON.parse(raw);
          memory.provider = providerOf(data.provider);
          memory.remember = index === 0;
          ['gemini', 'claude'].forEach(function (id) {
            if (data[id]) {
              memory[id].key = String(data[id].key || '');
              memory[id].model = String(data[id].model || memory[id].model);
            }
          });
          return getSettings();
        }
        /* 舊版（只有 Claude）的設定 */
        var legacy = store && store.getItem(LEGACY_STORAGE_KEY);
        if (legacy) {
          var old = JSON.parse(legacy);
          memory.provider = 'claude';
          memory.remember = index === 0;
          memory.claude.key = String(old.key || '');
          memory.claude.model = String(old.model || memory.claude.model);
          return getSettings();
        }
      } catch (error) {
        /* 讀不到就用預設值 */
      }
    }
    return getSettings();
  }

  /** 目前選用服務的設定；指定 provider 時取該服務的設定 */
  function getSettings(provider) {
    var id = providerOf(provider || memory.provider);
    return { provider: id, key: memory[id].key, model: memory[id].model, remember: memory.remember };
  }

  function persist() {
    [STORAGE_KEY, LEGACY_STORAGE_KEY].forEach(function (name) {
      [true, false].forEach(function (remember) {
        var store = storageFor(remember);
        try {
          if (store) {
            store.removeItem(name);
          }
        } catch (error) {
          /* 忽略 */
        }
      });
    });
    var hasKey = memory.gemini.key || memory.claude.key;
    var target = storageFor(memory.remember);
    try {
      if (target && hasKey) {
        target.setItem(
          STORAGE_KEY,
          JSON.stringify({ provider: memory.provider, gemini: memory.gemini, claude: memory.claude })
        );
      }
    } catch (error) {
      /* 無痕模式等情況：只留在記憶體 */
    }
  }

  function saveSettings(settings) {
    var input = settings || {};
    var id = providerOf(input.provider || memory.provider);
    memory.provider = id;
    memory[id].key = String(input.key || '').trim();
    memory[id].model = String(input.model || '').trim() || PROVIDERS[id].models[0].id;
    memory.remember = Boolean(input.remember);
    persist();
    return getSettings();
  }

  /** 清除所有服務的金鑰 */
  function clearSettings() {
    var provider = memory.provider;
    var models = { gemini: memory.gemini.model, claude: memory.claude.model };
    memory = freshMemory();
    memory.provider = provider;
    memory.gemini.model = models.gemini;
    memory.claude.model = models.claude;
    persist();
    return getSettings();
  }

  function isConfigured() {
    return memory[memory.provider].key.length > 20;
  }

  function maskKey(key) {
    var text = String(key || '');
    if (text.length <= 10) {
      return text ? '••••' : '';
    }
    return text.slice(0, 7) + '…' + text.slice(-4);
  }

  /* --------------------------------------------------------------------- */
  /* 提示詞與工具格式                                                      */
  /* --------------------------------------------------------------------- */

  var SYSTEM_PROMPT = [
    '你是管理科學／作業研究的建模助手。使用者會用中文（偶爾夾雜英文）描述一個最佳化問題，',
    '你的工作是把它轉成線性規劃模型或網路模型，並且只能呼叫 submit_model 工具回答。你只負責建模，不要求解。',
    '',
    '一般線性規劃（kind = "lp"）：',
    '- variables 依題目出現順序列出每個決策變數，label 用題目中的名稱（例如「產品 A」「桌子」）。',
    '- objective 為各變數的目標係數，長度必須等於變數數；sense 為 "max" 或 "min"。',
    '- 每條限制式的 coefficients 長度必須等於變數數，沒用到的變數填 0。',
    '- 關係符號：最多／不超過／上限／可用／預算 → "<="；至少／不少於／下限／需求須滿足 → ">="；恰好／等於 → "="。',
    '- 不要把「變數 ≥ 0」寫成限制式（系統會自動加上）。單一變數的上下限（例如 A 至少生產 10 件）要寫成限制式。',
    '- 比例或比較條件（例如「A 的產量不超過 B 的 2 倍」→ A − 2B ≤ 0）要移項成標準形式。',
    '- 數字保持題目的原始單位；若題目給售價與成本而目標是利潤，請自行相減並在 assumptions 說明。',
    '- 題目要求整數或不可分割 → integer = true；「是否選擇／投資」這類決策 → binary = true。',
    '',
    '網路模型（kind = "network"，填 network 欄位，variables／objective／constraints 留空陣列）：',
    '- network.type 一定要填：轉運問題 "transship"、最短路徑 "shortest"、最大流量 "maxflow"。',
    '- 每條弧線只寫一次起點與終點的節點名稱（例如「台中廠」「新竹倉」），名稱要與 nodes 完全一致。',
    '- 轉運問題中，工廠或產地是 supply、倉庫或物流中心是 transship、客戶或市場是 demand；供過於求或供不應求都照實填數量，轉運點不要填 amount。',
    '- network.unit 是貨物數量或距離的單位（例如「箱」「噸」「公里」），不是運費的「元」。',
    '- 轉運問題的 nodes 要標 role（supply／transship／demand）與 amount（供應量或需求量）。',
    '- 最短路徑與最大流量要填 source 與 sink（節點名稱）。',
    '- arcs 的 value 為成本、距離或容量；反方向也能走時把反向數值填在 reverse，只能單向時不要填 reverse。',
    '  最短路徑若題目說是無方向（雙向）道路，reverse 填與 value 相同的數字。',
    '',
    '共同規則：',
    '- 題目缺少的數字先填 0，並在 questions 用一句話說明缺了什麼；資訊完整時 questions 必須是空陣列，不要寫「無」。',
    '- assumptions 只寫會影響模型的推論（例如把「工時」視為人力、自行相減得到利潤）；不要重述題目已明確寫出的數字或變數定義，沒有就給空陣列。',
    '- 所有文字使用繁體中文，不要使用 LaTeX 或 $ 符號。',
    '- 若題目無法用線性規劃或上述網路模型表示，kind 填 "unsupported"，並在 questions 說明原因。',
    '- confidence 填 0 到 1：題目資訊完整且無歧義時接近 1，需要猜測時降低。'
  ].join('\n');

  var NUMBER_ARRAY = { type: 'array', items: { type: 'number' } };

  var TOOL = {
    name: 'submit_model',
    description: '回傳由題目建立的線性規劃模型或網路模型（只建模、不求解）。',
    input_schema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['lp', 'network', 'unsupported'], description: '模型種類' },
        title: { type: 'string', description: '題目的簡短名稱' },
        sense: { type: 'string', enum: ['max', 'min'] },
        objective_label: { type: 'string', description: '目標的名稱，例如「總利潤」「總成本」' },
        objective_unit: { type: 'string', description: '目標的單位，例如「元」「千元」' },
        variables: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              label: { type: 'string' },
              unit: { type: 'string' },
              integer: { type: 'boolean' },
              binary: { type: 'boolean' }
            },
            required: ['label']
          }
        },
        objective: NUMBER_ARRAY,
        constraints: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              label: { type: 'string', description: '限制式名稱，例如「人力」「A 產量下限」' },
              coefficients: NUMBER_ARRAY,
              op: { type: 'string', enum: ['<=', '>=', '='] },
              rhs: { type: 'number' },
              unit: { type: 'string' }
            },
            required: ['label', 'coefficients', 'op', 'rhs']
          }
        },
        network: {
          type: 'object',
          properties: {
            type: { type: 'string', enum: ['transship', 'shortest', 'maxflow'] },
            unit: { type: 'string' },
            nodes: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  role: { type: 'string', enum: ['supply', 'transship', 'demand'] },
                  amount: { type: 'number' }
                },
                required: ['name']
              }
            },
            arcs: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  from: { type: 'string' },
                  to: { type: 'string' },
                  value: { type: 'number' },
                  reverse: { type: 'number', description: '反方向的數值；只能單向時省略這個欄位' }
                },
                required: ['from', 'to', 'value']
              }
            },
            source: { type: 'string' },
            sink: { type: 'string' }
          },
          required: ['type', 'nodes', 'arcs']
        },
        assumptions: { type: 'array', items: { type: 'string' } },
        questions: { type: 'array', items: { type: 'string' } },
        confidence: { type: 'number', minimum: 0, maximum: 1 }
      },
      required: ['kind', 'assumptions', 'questions', 'confidence']
    }
  };

  /** Gemini 的 function calling 只接受 OpenAPI 的一小部分關鍵字，其餘（minimum 等）拿掉 */
  function geminiSchema(schema) {
    if (!schema || typeof schema !== 'object') {
      return schema;
    }
    var output = {};
    ['type', 'description', 'enum', 'required'].forEach(function (key) {
      if (schema[key] !== undefined) {
        output[key] = schema[key];
      }
    });
    if (schema.items) {
      output.items = geminiSchema(schema.items);
    }
    if (schema.properties) {
      output.properties = {};
      Object.keys(schema.properties).forEach(function (key) {
        output.properties[key] = geminiSchema(schema.properties[key]);
      });
    }
    return output;
  }

  /** 依服務組出 { url, headers, body } */
  /**
   * 依服務組出請求。spec 可指定 { system, tool, turns }：turns 為多輪對話
   * [{ role: 'user'|'assistant', text }]；沒給時就是單次的「題目 → 模型」解析。
   */
  function buildRequest(text, settingsInput, specInput) {
    var settings = settingsInput || getSettings();
    var provider = providerOf(settings.provider);
    var model = settings.model || PROVIDERS[provider].models[0].id;
    var spec = specInput || {};
    var system = spec.system || SYSTEM_PROMPT;
    var tool = spec.tool || TOOL;
    var turns = spec.turns || [{ role: 'user', text: String(text) }];
    if (provider === 'gemini') {
      return {
        provider: provider,
        url: 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': settings.key },
        body: {
          systemInstruction: { parts: [{ text: system }] },
          contents: turns.map(function (turn) {
            return { role: turn.role === 'assistant' ? 'model' : 'user', parts: [{ text: String(turn.text) }] };
          }),
          tools: [{ functionDeclarations: [{ name: tool.name, description: tool.description, parameters: geminiSchema(tool.input_schema) }] }],
          toolConfig: { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: [tool.name] } },
          generationConfig: { temperature: 0, maxOutputTokens: 8192 }
        }
      };
    }
    return {
      provider: provider,
      url: 'https://api.anthropic.com/v1/messages',
      headers: {
        'content-type': 'application/json',
        'x-api-key': settings.key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      },
      body: {
        model: model,
        max_tokens: 4096,
        system: system,
        tools: [tool],
        tool_choice: { type: 'tool', name: tool.name },
        messages: turns.map(function (turn) {
          return { role: turn.role === 'assistant' ? 'assistant' : 'user', content: String(turn.text) };
        })
      }
    };
  }

  /* --------------------------------------------------------------------- */
  /* 呼叫 API                                                              */
  /* --------------------------------------------------------------------- */

  function friendlyError(provider, status, apiMessage) {
    var detail = apiMessage ? '（' + apiMessage + '）' : '';
    var message = String(apiMessage || '');
    if (provider === 'gemini') {
      if ((status === 400 || status === 401 || status === 403) && /api key|API_KEY/i.test(message)) {
        return 'Gemini API 金鑰無效，請到「AI 設定」重新貼上金鑰。' + detail;
      }
      if (status === 403) {
        return '這把金鑰沒有使用 Gemini API 的權限，請到 Google AI Studio 確認金鑰。' + detail;
      }
      if (status === 404) {
        return '找不到指定的 Gemini 模型（可能已停用），請到「AI 設定」改選其他模型。' + detail;
      }
      if (status === 429) {
        return '已達 Gemini 免費額度上限：每分鐘次數有限，請等一分鐘再試；若是每日次數用完，請明天再試或改選「Flash-Lite」模型。' + detail;
      }
      if (status === 400) {
        return 'Gemini 拒絕了這次請求' + detail + '。';
      }
      if (status >= 500) {
        return 'Gemini 服務暫時忙碌，請稍後再試。' + detail;
      }
      return 'AI 解析失敗（HTTP ' + status + '）' + detail;
    }
    if (status === 401) {
      return 'API 金鑰無效或已被停用，請到「AI 設定」重新貼上金鑰。' + detail;
    }
    if (status === 403) {
      return '這把金鑰沒有使用權限。' + detail;
    }
    if (status === 404) {
      return '找不到指定的模型，請到「AI 設定」改選其他模型。' + detail;
    }
    if (status === 429) {
      return '請求太頻繁或額度已用完，請稍後再試，或到 Claude Console 檢查帳戶餘額。' + detail;
    }
    if (status === 400) {
      return '請求格式被拒絕' + detail + '。若訊息提到 credit 或 billing，表示帳戶餘額不足。';
    }
    if (status === 529 || status >= 500) {
      return 'Claude 服務暫時忙碌，請稍後再試。' + detail;
    }
    return 'AI 解析失敗（HTTP ' + status + '）' + detail;
  }

  /** 從回應中取出 submit_model 的參數 */
  function extractCall(provider, data, settings, toolName) {
    var wanted = toolName || TOOL.name;
    if (provider === 'gemini') {
      if (!data || !Array.isArray(data.candidates) || !data.candidates.length) {
        if (data && data.promptFeedback && data.promptFeedback.blockReason) {
          throw new Error('Gemini 拒絕處理這段文字（' + data.promptFeedback.blockReason + '），請改寫題目再試。');
        }
        throw new Error('AI 回傳的內容格式不正確。');
      }
      var candidate = data.candidates[0];
      var parts = (candidate.content && candidate.content.parts) || [];
      var call = parts.filter(function (part) {
        return part && part.functionCall && part.functionCall.name === wanted;
      })[0];
      if (!call) {
        if (candidate.finishReason === 'MAX_TOKENS') {
          throw new Error('題目太長，AI 的回答被截斷了。請把題目拆短一點再試。');
        }
        throw new Error('AI 沒有回傳模型資料' + (candidate.finishReason ? '（' + candidate.finishReason + '）' : '') + '，請再試一次。');
      }
      return { input: call.functionCall.args || {}, usage: data.usageMetadata || null, model: data.modelVersion || settings.model };
    }
    if (!data || !Array.isArray(data.content)) {
      throw new Error('AI 回傳的內容格式不正確。');
    }
    if (data.stop_reason === 'max_tokens') {
      throw new Error('題目太長，AI 的回答被截斷了。請把題目拆短一點再試。');
    }
    var block = data.content.filter(function (item) {
      return item && item.type === 'tool_use' && item.name === wanted;
    })[0];
    if (!block || !block.input) {
      throw new Error('AI 沒有回傳模型資料，請再試一次。');
    }
    return { input: block.input, usage: data.usage || null, model: data.model || settings.model };
  }

  /**
   * 送出題目並取得 submit_model 的輸入。fetchImpl 可替換（測試用）。
   * 回傳 Promise<{ input, usage, model, provider }>，失敗時 reject 一個帶有中文訊息的 Error。
   */
  function requestModel(text, options) {
    var opts = options || {};
    var settings = opts.settings || getSettings();
    var provider = providerOf(settings.provider);
    var fetchImpl = opts.fetch || (global.fetch ? global.fetch.bind(global) : null);
    if (!fetchImpl) {
      return Promise.reject(new Error('這個瀏覽器不支援網路請求。'));
    }
    if (!settings.key) {
      return Promise.reject(new Error('尚未設定 API 金鑰，請先到「AI 設定」貼上金鑰。'));
    }
    var request = buildRequest(text, settings, opts.spec);
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timeout = opts.timeout || TIMEOUT_MS;
    var timer = setTimeout(function () {
      if (controller) {
        controller.abort();
      }
    }, timeout);

    return fetchImpl(request.url, {
      method: 'POST',
      headers: request.headers,
      body: JSON.stringify(request.body),
      signal: controller ? controller.signal : undefined
    })
      .then(
        function (response) {
          return response.text().then(function (body) {
            var data = null;
            try {
              data = body ? JSON.parse(body) : null;
            } catch (error) {
              data = null;
            }
            if (!response.ok) {
              var message = data && data.error && data.error.message;
              throw new Error(friendlyError(provider, response.status, message));
            }
            return data;
          });
        },
        function (error) {
          if (error && error.name === 'AbortError') {
            throw new Error('AI 回應逾時（超過 ' + Math.round(timeout / 1000) + ' 秒），請再試一次或改用較快的模型。');
          }
          throw new Error('連不到 ' + PROVIDERS[provider].name + ' API，請檢查網路連線。（' + (error && error.message ? error.message : '網路錯誤') + '）');
        }
      )
      .then(function (data) {
        clearTimeout(timer);
        var reply = extractCall(provider, data, settings, opts.spec && opts.spec.tool ? opts.spec.tool.name : null);
        reply.provider = provider;
        return reply;
      })
      .catch(function (error) {
        clearTimeout(timer);
        throw error;
      });
  }

  /* --------------------------------------------------------------------- */
  /* 驗證與轉換                                                            */
  /* --------------------------------------------------------------------- */

  function numberText(value, where, errors) {
    if (typeof value === 'string' && value.trim() !== '') {
      value = Number(value);
    }
    if (typeof value !== 'number' || !isFinite(value)) {
      errors.push(where + ' 不是有效數字（' + JSON.stringify(value) + '）。');
      return '0';
    }
    /* 0.1 + 0.2 這類浮點誤差：四捨五入到 10 位小數再轉成精確分數 */
    var rounded = Math.round(value * 1e10) / 1e10;
    var text = String(rounded);
    if (/e/i.test(text)) {
      text = rounded.toFixed(10).replace(/0+$/, '').replace(/\.$/, '');
    }
    try {
      Frac.coerce(text);
    } catch (error) {
      errors.push(where + ' 無法轉成精確數字（' + text + '）。');
      return '0';
    }
    return text;
  }

  /* 「無」「沒有」這類回答代表沒有內容，不算一個問題或假設 */
  var EMPTY_ANSWER_RE = /^(?:無|沒有|皆無|均無|暫無|無缺少的?資訊|沒有缺少的?資訊|資訊(?:已)?完整|題目資訊完整|無其他假設|沒有其他假設|none|n\/?a|null|nil|-+)[。.！!]?$/i;

  /** 拿掉 LaTeX 記號：$x_1$ → x1、\le → ≤ */
  function stripLatex(text) {
    return String(text)
      .replace(/\$\$([^$]*)\$\$/g, '$1')
      .replace(/\$([^$]*)\$/g, '$1')
      .replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, '$1/$2')
      .replace(/\\text\{([^{}]*)\}/g, '$1')
      .replace(/\\cdot\b/g, '·')
      .replace(/\\div\b/g, '÷')
      .replace(/\\neq?\b/g, '≠')
      .replace(/\\(?:le|leq)\b/g, '≤')
      .replace(/\\(?:ge|geq)\b/g, '≥')
      .replace(/\\times\b/g, '×')
      .replace(/([A-Za-z])_\{?(\d+)\}?/g, '$1$2');
  }

  /** 對話回答：去掉 LaTeX 與 Markdown 記號，但保留換行 */
  function chatText(text) {
    return stripLatex(text)
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/^\s*[*-]\s+/gm, '• ')
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function plainText(text) {
    return stripLatex(text)
      .replace(/\$([^$]*)\$/g, '$1')
      .replace(/\\(?:le|leq)\b/g, '≤')
      .replace(/\\(?:ge|geq)\b/g, '≥')
      .replace(/\\times\b/g, '×')
      .replace(/([A-Za-z])_\{?(\d+)\}?/g, '$1$2')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function cleanList(list) {
    return (Array.isArray(list) ? list : [])
      .map(function (item) {
        return plainText(item == null ? '' : item);
      })
      .filter(function (text) {
        return text && !EMPTY_ANSWER_RE.test(text);
      })
      .slice(0, 12);
  }

  /**
   * 交叉驗證：AI 與離線規則引擎各自獨立解析，得到完全相同的模型時，
   * 代表兩種方法互相印證，信心度提高到 98%。
   */
  function crossCheck(aiResult, ruleResult) {
    if (!aiResult || !aiResult.ok || !ruleResult || !ruleResult.model) {
      return aiResult;
    }
    if (sameModel(aiResult.model, ruleResult.model)) {
      aiResult.confidence = Math.max(aiResult.confidence || 0, 0.98);
      aiResult.crossChecked = true;
      if (!aiResult.findings.some(function (finding) {
        return finding.label === '交叉驗證';
      })) {
        aiResult.findings.splice(1, 0, { label: '交叉驗證', value: '✓ 與離線規則解析得到完全相同的模型' });
      }
    }
    return aiResult;
  }

  var OP_SYMBOL = { '<=': '≤', '>=': '≥', '=': '=' };

  function formatTerms(coefficients, labels) {
    var parts = [];
    coefficients.forEach(function (text, index) {
      if (Number(text) === 0) {
        return;
      }
      var negative = text.charAt(0) === '-';
      var magnitude = negative ? text.slice(1) : text;
      var term = (magnitude === '1' ? '' : magnitude + ' ') + labels[index];
      parts.push(parts.length ? (negative ? '− ' : '+ ') + term : (negative ? '−' : '') + term);
    });
    return parts.length ? parts.join(' ') : '0';
  }

  function shortLabel(label, index) {
    var text = String(label || '').replace(/^產品\s*/, '').trim();
    return text || 'x' + (index + 1);
  }

  function convertLP(input, errors, warnings, findings) {
    var variables = Array.isArray(input.variables) ? input.variables : [];
    var count = variables.length;
    if (!count) {
      errors.push('AI 沒有列出任何決策變數。');
      return null;
    }
    if (count > modelLib.MAX_VARIABLES) {
      errors.push('決策變數太多（' + count + ' 個，上限 ' + modelLib.MAX_VARIABLES + '）。');
      return null;
    }
    var labels = variables.map(function (variable, index) {
      return String((variable && variable.label) || 'x' + (index + 1)).trim();
    });
    var shortLabels = labels.map(shortLabel);

    var objective = Array.isArray(input.objective) ? input.objective : [];
    if (objective.length !== count) {
      errors.push('目標係數有 ' + objective.length + ' 個，但決策變數有 ' + count + ' 個。');
      return null;
    }
    var c = objective.map(function (value, index) {
      return numberText(value, '「' + labels[index] + '」的目標係數', errors);
    });

    var rawConstraints = Array.isArray(input.constraints) ? input.constraints : [];
    if (!rawConstraints.length) {
      errors.push('AI 沒有列出任何限制式。');
      return null;
    }
    if (rawConstraints.length > modelLib.MAX_CONSTRAINTS) {
      errors.push('限制式太多（' + rawConstraints.length + ' 條，上限 ' + modelLib.MAX_CONSTRAINTS + '）。');
      return null;
    }
    var constraints = rawConstraints.map(function (raw, row) {
      var item = raw || {};
      var label = String(item.label || '限制式' + (row + 1)).trim();
      var coefficients = Array.isArray(item.coefficients) ? item.coefficients.slice() : [];
      if (coefficients.length > count) {
        errors.push('限制式「' + label + '」有 ' + coefficients.length + ' 個係數，多於變數數 ' + count + '。');
      } else if (coefficients.length < count) {
        warnings.push('限制式「' + label + '」只有 ' + coefficients.length + ' 個係數，不足的部分以 0 補上，請確認。');
        while (coefficients.length < count) {
          coefficients.push(0);
        }
      }
      if (!OP_SYMBOL[item.op]) {
        errors.push('限制式「' + label + '」的關係符號「' + item.op + '」無法辨識。');
      }
      return {
        label: label,
        a: coefficients.slice(0, count).map(function (value, index) {
          return numberText(value, '限制式「' + label + '」中「' + labels[index] + '」的係數', errors);
        }),
        op: OP_SYMBOL[item.op] ? item.op : '<=',
        b: numberText(item.rhs, '限制式「' + label + '」的右端值', errors),
        unit: String(item.unit || '').trim()
      };
    });
    if (errors.length) {
      return null;
    }

    var binary = variables.map(function (variable) {
      return Boolean(variable && variable.binary);
    });
    var integer = variables.map(function (variable, index) {
      return Boolean(variable && variable.integer) && !binary[index];
    });
    var sense = input.sense === 'min' ? 'min' : 'max';
    if (input.sense !== 'max' && input.sense !== 'min') {
      warnings.push('AI 沒有指定最大化或最小化，暫以最大化計算。');
    }

    var built = modelLib.create({
      sense: sense,
      varNames: labels.map(function (label, index) {
        return 'x' + (index + 1);
      }),
      c: c,
      constraints: constraints.map(function (constraint) {
        return { a: constraint.a, op: constraint.op, b: constraint.b, label: constraint.label };
      }),
      integer: integer,
      binary: binary,
      meta: {
        objectiveLabel: String(input.objective_label || (sense === 'max' ? '總利潤' : '總成本')),
        objectiveUnit: String(input.objective_unit || ''),
        variableUnit: String((variables[0] && variables[0].unit) || '單位'),
        variableLabels: labels,
        resourceLabels: constraints.map(function (constraint) {
          return constraint.label;
        })
      }
    });
    modelLib.validate(built).errors.forEach(function (issue) {
      errors.push(issue.message);
    });
    if (errors.length) {
      return null;
    }

    findings.push({ label: '問題類型', value: (sense === 'max' ? '最大化' : '最小化') + '（' + (input.objective_label || '目標') + '）' });
    findings.push({ label: '決策變數', value: labels.join('、') + '（共 ' + count + ' 個）' });
    findings.push({
      label: '目標係數',
      value: shortLabels.map(function (label, index) {
        return label + ' = ' + c[index];
      }).join('、') + (input.objective_unit ? '（' + input.objective_unit + '）' : '')
    });
    constraints.forEach(function (constraint, index) {
      findings.push({
        label: '限制 ' + (index + 1) + '・' + constraint.label,
        value: formatTerms(constraint.a, shortLabels) + ' ' + OP_SYMBOL[constraint.op] + ' ' + constraint.b + (constraint.unit ? ' ' + constraint.unit : '')
      });
    });
    var typeNotes = [];
    if (integer.some(Boolean)) {
      typeNotes.push('整數：' + shortLabels.filter(function (label, index) {
        return integer[index];
      }).join('、'));
    }
    if (binary.some(Boolean)) {
      typeNotes.push('0-1：' + shortLabels.filter(function (label, index) {
        return binary[index];
      }).join('、'));
    }
    if (typeNotes.length) {
      findings.push({ label: '變數型態', value: typeNotes.join('；') });
    }
    return { model: built };
  }

  var TYPE_SYNONYMS = [
    { type: 'transship', re: /transship|轉運|中繼|配送|運輸|transport|distribution/i },
    { type: 'shortest', re: /short|最短|路徑|路線|path|route/i },
    { type: 'maxflow', re: /max.?flow|maximal|maximum|最大流|流量|flow|容量/i }
  ];
  var ROLE_SYNONYMS = [
    { role: 'supply', re: /^(?:supply|supplier|source|origin|plant|factory|供應|供給|供應點|產地|工廠|來源)/i },
    { role: 'demand', re: /^(?:demand|customer|destination|sink|market|需求|需求點|客戶|市場|目的地)/i },
    { role: 'transship', re: /^(?:transship|transshipment|warehouse|hub|depot|intermediate|轉運|轉運點|倉|物流|中繼|中間)/i }
  ];

  function normalizeType(value) {
    var text = String(value || '').trim();
    var NET = LPC.network;
    if (NET.TYPES[text]) {
      return text;
    }
    for (var index = 0; index < TYPE_SYNONYMS.length; index += 1) {
      if (TYPE_SYNONYMS[index].re.test(text)) {
        return TYPE_SYNONYMS[index].type;
      }
    }
    return '';
  }

  function normalizeRole(value) {
    var text = String(value || '').trim();
    if (text === 'supply' || text === 'demand' || text === 'transship') {
      return text;
    }
    for (var index = 0; index < ROLE_SYNONYMS.length; index += 1) {
      if (ROLE_SYNONYMS[index].re.test(text)) {
        return ROLE_SYNONYMS[index].role;
      }
    }
    return 'transship';
  }

  /** 找出網路資料：正常在 input.network，也接受 AI 放在最外層或包成 JSON 字串 */
  function networkPart(input) {
    var raw = input.network;
    if (typeof raw === 'string') {
      try {
        raw = JSON.parse(raw);
      } catch (error) {
        raw = null;
      }
    }
    if (!raw || typeof raw !== 'object') {
      raw = {};
    }
    var merged = {};
    ['type', 'unit', 'nodes', 'arcs', 'source', 'sink'].forEach(function (key) {
      merged[key] = raw[key] !== undefined ? raw[key] : input[key === 'type' ? 'network_type' : key];
    });
    if (merged.type === undefined && raw.network_type !== undefined) {
      merged.type = raw.network_type;
    }
    return merged;
  }

  /**
   * 網路模型的單位是「流量」的單位（箱、噸、公里）。AI 有時會把運費的「元」填進來，
   * 轉運問題這樣會變成「總供應量 350 元」，所以金額單位一律不採用。
   */
  function networkUnit(value, type) {
    var unit = String(value || '').trim();
    if (type !== 'shortest' && /^(?:元|萬元|千元|美元|塊|NT\$?|\$)$/.test(unit)) {
      return '';
    }
    return unit;
  }

  function convertNetwork(input, errors, warnings, findings) {
    var NET = LPC.network;
    if (!NET) {
      errors.push('網路模型模組未載入。');
      return null;
    }
    var raw = networkPart(input);
    if (!Array.isArray(raw.nodes) || !raw.nodes.length || !Array.isArray(raw.arcs) || !raw.arcs.length) {
      errors.push('AI 回傳的網路模型缺少節點或弧線。');
      return null;
    }
    var type = normalizeType(raw.type);
    if (!type) {
      /* AI 沒寫題型：依內容推測 */
      var roles = raw.nodes.map(function (node) {
        return normalizeRole(node && node.role);
      });
      var hasAmounts = raw.nodes.some(function (node) {
        return node && node.amount !== undefined && node.amount !== null && node.amount !== '';
      });
      var hint = [input.title, input.objective_label, input.network_type].join(' ');
      if (roles.indexOf('supply') >= 0 || roles.indexOf('demand') >= 0 || hasAmounts) {
        type = 'transship';
      } else if (normalizeType(hint)) {
        type = normalizeType(hint);
      } else {
        type = input.sense === 'max' ? 'maxflow' : 'shortest';
      }
      warnings.push('AI 沒有寫明網路題型，系統依內容推測為「' + NET.TYPES[type].name + '」，請確認。');
    }
    raw.type = type;
    var nodes = (Array.isArray(raw.nodes) ? raw.nodes : []).map(function (node, index) {
      var item = node || {};
      return {
        name: String(item.name || '').trim(),
        role: normalizeRole(item.role),
        amount: normalizeRole(item.role) === 'transship' || item.amount === undefined || item.amount === null ? '' : numberText(item.amount, '節點「' + (item.name || index + 1) + '」的數量', errors)
      };
    });
    var arcs = (Array.isArray(raw.arcs) ? raw.arcs : []).map(function (arc) {
      var item = arc || {};
      var label = String(item.from) + ' → ' + String(item.to);
      return {
        from: String(item.from || '').trim(),
        to: String(item.to || '').trim(),
        value: numberText(item.value, '弧線 ' + label + ' 的數值', errors),
        reverse: item.reverse === undefined || item.reverse === null ? '' : numberText(item.reverse, '弧線 ' + label + ' 的反向數值', errors)
      };
    });
    if (errors.length) {
      return null;
    }
    var spec = NET.create({
      type: raw.type,
      title: String(input.title || ''),
      unit: networkUnit(raw.unit, type),
      nodes: nodes,
      arcs: arcs,
      source: String(raw.source || ''),
      sink: String(raw.sink || '')
    });
    var built = NET.buildModel(spec);
    if (!built.ok) {
      built.compiled.errors.forEach(function (message) {
        errors.push(message);
      });
      return null;
    }
    built.compiled.warnings.forEach(function (message) {
      warnings.push(message);
    });
    findings.push({ label: '問題類型', value: NET.TYPES[spec.type].name + '（' + NET.TYPES[spec.type].en + '）' });
    findings.push({ label: '節點', value: spec.nodes.map(function (node) {
      return node.name;
    }).join('、') + '（共 ' + spec.nodes.length + ' 個）' });
    findings.push({ label: '弧線', value: built.compiled.arcs.length + ' 條（含反向）' });
    if (spec.type === 'transship') {
      findings.push({ label: '供應點', value: spec.nodes.filter(function (node) {
        return node.role === 'supply';
      }).map(function (node) {
        return node.name + ' ' + node.amount;
      }).join('、') || '？' });
      findings.push({ label: '需求點', value: spec.nodes.filter(function (node) {
        return node.role === 'demand';
      }).map(function (node) {
        return node.name + ' ' + node.amount;
      }).join('、') || '？' });
    } else {
      findings.push({ label: spec.type === 'shortest' ? '起點 → 終點' : 'Source → Sink', value: spec.source + ' → ' + spec.sink });
    }
    findings.push({ label: '建立的模型', value: built.model.varNames.length + ' 個變數、' + built.model.constraints.length + ' 條限制式' });
    return { model: built.model, network: spec };
  }

  /** 把 submit_model 的輸入轉成與規則引擎相同格式的結果 */
  function toResult(input, meta) {
    var info = meta || {};
    var errors = [];
    var warnings = [];
    var providerName = PROVIDERS[providerOf(info.provider || memory.provider)].name;
    var findings = [{ label: '解析方式', value: 'AI 解析（' + providerName + ' · ' + (info.model || getSettings().model) + '）' }];
    var data = input && typeof input === 'object' ? input : {};
    var assumptions = cleanList(data.assumptions);
    var questions = cleanList(data.questions);
    var converted = null;

    if (data.kind === 'unsupported') {
      return {
        ok: false,
        mode: 'ai',
        model: null,
        findings: findings,
        warnings: ['AI 判斷這個題目無法用線性規劃或網路模型表示。'].concat(questions.map(function (text) {
          return 'AI 說明：' + text;
        })),
        confidence: 0,
        assumptions: assumptions,
        questions: questions
      };
    }
    if (data.kind === 'network') {
      converted = convertNetwork(data, errors, warnings, findings);
    } else if (data.kind === 'lp') {
      converted = convertLP(data, errors, warnings, findings);
    } else {
      errors.push('AI 回傳了無法辨識的模型種類（' + data.kind + '）。');
    }

    if (!converted) {
      return {
        raw: data,
        ok: false,
        mode: 'ai',
        model: null,
        findings: findings,
        warnings: ['AI 回傳的模型沒有通過本機檢查，因此不套用：'].concat(errors),
        confidence: 0,
        assumptions: assumptions,
        questions: questions
      };
    }

    questions.forEach(function (text) {
      warnings.push('題目可能缺少的資訊：' + text);
    });
    assumptions.forEach(function (text) {
      warnings.push('AI 的假設：' + text);
    });

    var selfRated = typeof data.confidence === 'number' && isFinite(data.confidence) ? data.confidence : 0.7;
    var confidence = Math.max(0.05, Math.min(0.95, selfRated));
    if (questions.length) {
      confidence = Math.min(confidence, 0.7);
    }

    var result = {
      raw: data,
      ok: true,
      mode: 'ai',
      model: converted.model,
      findings: findings,
      warnings: warnings,
      confidence: confidence,
      assumptions: assumptions,
      questions: questions,
      usage: info.usage || null
    };
    if (converted.network) {
      result.network = converted.network;
    }
    return result;
  }

  /** 一次完成：呼叫 API → 驗證 → 轉換 */
  function parse(text, options) {
    return requestModel(text, options).then(function (reply) {
      return toResult(reply.input, { model: reply.model, usage: reply.usage, provider: reply.provider });
    });
  }

  /* --------------------------------------------------------------------- */
  /* 兩種解析結果是否相同（用於比較）                                      */
  /* --------------------------------------------------------------------- */

  function signature(model) {
    if (!model) {
      return null;
    }
    var number = function (text) {
      try {
        return Frac.coerce(text).toString();
      } catch (error) {
        return String(text);
      }
    };
    var rows = model.constraints
      .map(function (constraint) {
        return constraint.a.map(number).join(',') + constraint.op + number(constraint.b);
      })
      .sort();
    return [
      model.sense,
      model.c.map(number).join(','),
      rows.join(';'),
      (model.integer || []).map(Boolean).join(','),
      (model.binary || []).map(Boolean).join(',')
    ].join('|');
  }

  function sameModel(left, right) {
    var a = signature(left);
    return a !== null && a === signature(right);
  }

  loadSettings();

  /* --------------------------------------------------------------------- */
  /* 多輪對話：修改模型、補充資訊、問結果與觀念                            */
  /* --------------------------------------------------------------------- */

  var CHAT_SYSTEM = [
    '你是管理科學／作業研究課程的助教，正在協助使用者處理一個線性規劃（或網路模型）題目。',
    '每次使用者發問時，訊息開頭會附上【原始題目】、【目前模型】（JSON）與【目前最佳解】（由本機精確求解器算出），請以這些資料為準。',
    '你只能呼叫 chat_reply 工具回答，所有文字使用繁體中文，不要使用 LaTeX 或 $ 符號，回答簡潔、像老師講解。',
    '',
    '依使用者的意圖處理：',
    '1. 問結果或觀念（例如「為什麼 B 是 0？」「影子價格是什麼意思？」）：在 reply 解釋，proposes_change 填 false。',
    '   需要數字時只能引用【目前最佳解】裡的數字，不要自己求解或猜測新的最佳值。',
    '2. 要修改模型或補充題目缺的資訊（例如「人力改成 150」「再加一條 A 至少 10 件」「B 的利潤是 40 元」）：',
    '   proposes_change 填 true，在 model 填入「修改後的完整模型」（格式與【目前模型】相同，不是只填差異），',
    '   change_summary 用一句一點列出改了什麼，reply 簡短說明。沒有被要求改的部分必須保持原樣，包含名稱與順序。',
    '   修改後的最佳解會由本機重新計算，你不需要預測。',
    '3. 資訊不足、無法確定使用者要改什麼：在 reply 反問，proposes_change 填 false。',
    '',
    '模型格式規則：' ,
    SYSTEM_PROMPT.split('\n').slice(2).join('\n')
  ].join('\n');

  var CHAT_TOOL = {
    name: 'chat_reply',
    description: '回覆使用者；若要修改模型，附上修改後的完整模型。',
    input_schema: {
      type: 'object',
      properties: {
        reply: { type: 'string', description: '給使用者看的回答（繁體中文）' },
        proposes_change: { type: 'boolean', description: '是否提出修改後的模型' },
        change_summary: { type: 'array', items: { type: 'string' }, description: '改了什麼，每點一句' },
        model: TOOL.input_schema
      },
      required: ['reply', 'proposes_change']
    }
  };

  function num(value) {
    try {
      var number = Frac.coerce(value).toNumber();
      return Math.round(number * 1e10) / 1e10;
    } catch (error) {
      return 0;
    }
  }

  /** 把目前的解析結果轉回 submit_model 的格式，當作對話的上下文 */
  function modelToInput(result) {
    if (!result || !result.model) {
      return null;
    }
    if (result.network) {
      var spec = result.network;
      return {
        kind: 'network',
        network: {
          type: spec.type,
          unit: spec.unit || '',
          nodes: spec.nodes.map(function (node) {
            var item = { name: node.name, role: node.role };
            if (node.role !== 'transship' && node.amount !== '') {
              item.amount = num(node.amount);
            }
            return item;
          }),
          arcs: spec.arcs.map(function (arc) {
            var item = { from: arc.from, to: arc.to, value: num(arc.value) };
            if (arc.reverse !== '') {
              item.reverse = num(arc.reverse);
            }
            return item;
          }),
          source: spec.source,
          sink: spec.sink
        }
      };
    }
    var model = result.model;
    var labels = (model.meta && model.meta.variableLabels) || model.varNames;
    return {
      kind: 'lp',
      sense: model.sense,
      objective_label: (model.meta && model.meta.objectiveLabel) || '',
      objective_unit: (model.meta && model.meta.objectiveUnit) || '',
      variables: model.varNames.map(function (name, index) {
        return { label: labels[index] || name, integer: Boolean(model.integer[index]), binary: Boolean(model.binary[index]) };
      }),
      objective: model.c.map(num),
      constraints: model.constraints.map(function (constraint, index) {
        return { label: constraint.label || '限制式' + (index + 1), coefficients: constraint.a.map(num), op: constraint.op, rhs: num(constraint.b) };
      })
    };
  }

  function fmtNumber(value) {
    try {
      return modelLib.fmt(Frac.coerce(value), { digits: 4 });
    } catch (error) {
      return String(value);
    }
  }

  /** 由本機求解目前的模型，整理成給 AI 讀的文字 */
  function solutionSummary(result) {
    if (!result || !result.model) {
      return '（尚未建立模型）';
    }
    try {
      if (result.network && LPC.network) {
        var net = LPC.network.solve(result.network);
        if (net.status !== 'optimal') {
          return '狀態：' + (net.status === 'infeasible' ? '無可行解' : net.status);
        }
        var value = net.type === 'maxflow' ? net.maxFlow : net.z;
        return [
          '狀態：最佳解',
          (net.type === 'maxflow' ? '最大流量 F* = ' : '最佳目標值 Z* = ') + fmtNumber(value),
          '有流量的弧線：' + net.arcs.filter(function (arc) {
            return arc.used;
          }).map(function (arc) {
            return arc.from + '→' + arc.to + ' = ' + fmtNumber(arc.flow);
          }).join('、')
        ].concat(net.path ? ['路徑：' + net.path.nodes.join(' → ')] : []).join('\n');
      }
      var model = result.model;
      var input = modelLib.toSolverInput(model);
      var integer = input.integer.some(Boolean) || input.binary.some(Boolean);
      var solved = integer ? LPC.solver.solveInteger(input, { nodeLimit: 3000 }) : LPC.solver.solveLP(input, {});
      if (solved.status !== 'optimal') {
        return '狀態：' + (solved.status === 'infeasible' ? '無可行解' : solved.status === 'unbounded' ? '目標函數無界' : solved.status);
      }
      var labels = (model.meta && model.meta.variableLabels) || model.varNames;
      var lines = ['狀態：最佳解' + (integer ? '（整數規劃，影子價格不適用）' : ''), '最佳目標值 Z* = ' + fmtNumber(solved.z)];
      lines.push('決策變數：' + model.varNames.map(function (name, index) {
        return labels[index] + ' = ' + fmtNumber(solved.x[index]);
      }).join('、'));
      (solved.constraints || []).forEach(function (info, index) {
        var constraint = model.constraints[index];
        if (!constraint || !info) {
          return;
        }
        lines.push(
          '限制式「' + (constraint.label || index + 1) + '」：左邊 = ' + fmtNumber(info.lhs) + '，右端值 = ' + fmtNumber(constraint.b) +
            (info.binding ? '（緊束）' : '（剩餘 ' + fmtNumber(info.slack) + '）') +
            (!integer && info.shadow !== undefined && info.shadow !== null ? '，影子價格 = ' + fmtNumber(info.shadow) : '')
        );
      });
      return lines.join('\n');
    } catch (error) {
      return '（求解時發生錯誤：' + error.message + '）';
    }
  }

  var OP_TEXT = { '<=': '≤', '>=': '≥', '=': '=' };

  function shortLabels(model) {
    return ((model.meta && model.meta.variableLabels) || model.varNames).map(shortLabel);
  }

  function sameNumber(left, right) {
    try {
      return Frac.coerce(left).eq(Frac.coerce(right));
    } catch (error) {
      return String(left) === String(right);
    }
  }

  function constraintText(constraint, labels) {
    return formatTerms(constraint.a.map(String), labels) + ' ' + OP_TEXT[constraint.op] + ' ' + fmtNumber(constraint.b);
  }

  /** 比較兩個網路規格，列出變更 */
  function diffNetwork(before, after) {
    var out = [];
    var NET = LPC.network;
    if (before.type !== after.type) {
      out.push('題型：' + NET.TYPES[before.type].name + ' → ' + NET.TYPES[after.type].name);
    }
    if (after.type !== 'transship') {
      if (before.source !== after.source) {
        out.push('起點：' + before.source + ' → ' + after.source);
      }
      if (before.sink !== after.sink) {
        out.push('終點：' + before.sink + ' → ' + after.sink);
      }
    }
    var oldNodes = {};
    before.nodes.forEach(function (node) {
      oldNodes[node.name] = node;
    });
    var newNames = {};
    after.nodes.forEach(function (node) {
      newNames[node.name] = true;
      var old = oldNodes[node.name];
      if (!old) {
        out.push('新增節點：' + node.name + (node.amount ? '（' + NET.ROLE_NAMES[node.role] + ' ' + node.amount + '）' : ''));
        return;
      }
      if (old.role !== node.role) {
        out.push(node.name + '：' + NET.ROLE_NAMES[old.role] + ' → ' + NET.ROLE_NAMES[node.role]);
      }
      if (node.role !== 'transship' && old.amount !== '' && node.amount !== '' && !sameNumber(old.amount, node.amount)) {
        out.push(node.name + (node.role === 'supply' ? ' 供應量：' : ' 需求量：') + old.amount + ' → ' + node.amount);
      }
    });
    before.nodes.forEach(function (node) {
      if (!newNames[node.name]) {
        out.push('刪除節點：' + node.name);
      }
    });
    var key = function (arc) {
      return arc.from + ' → ' + arc.to;
    };
    var oldArcs = {};
    before.arcs.forEach(function (arc) {
      oldArcs[key(arc)] = arc;
    });
    var seen = {};
    after.arcs.forEach(function (arc) {
      var old = oldArcs[key(arc)];
      seen[key(arc)] = true;
      if (!old) {
        out.push('新增弧線：' + key(arc) + ' ' + arc.value);
        return;
      }
      if (!sameNumber(old.value, arc.value)) {
        out.push('弧線 ' + key(arc) + '：' + old.value + ' → ' + arc.value);
      }
      if ((old.reverse || '') !== (arc.reverse || '') && !(old.reverse && arc.reverse && sameNumber(old.reverse, arc.reverse))) {
        out.push('弧線 ' + key(arc) + ' 反向：' + (old.reverse || '無') + ' → ' + (arc.reverse || '無'));
      }
    });
    before.arcs.forEach(function (arc) {
      if (!seen[key(arc)]) {
        out.push('刪除弧線：' + key(arc));
      }
    });
    return out;
  }

  /** 比較修改前後的模型，列出使用者看得懂的變更清單（例如「人力 右端值：120 → 150」） */
  function describeChanges(beforeResult, afterResult) {
    if (!afterResult || !afterResult.model) {
      return [];
    }
    if (!beforeResult || !beforeResult.model) {
      return ['建立新模型：' + afterResult.model.varNames.length + ' 個變數、' + afterResult.model.constraints.length + ' 條限制式'];
    }
    if (beforeResult.network && afterResult.network) {
      return diffNetwork(beforeResult.network, afterResult.network);
    }
    if (Boolean(beforeResult.network) !== Boolean(afterResult.network)) {
      return ['模型種類改變：' + (afterResult.network ? '改成網路模型' : '改成一般線性規劃')];
    }
    var before = beforeResult.model;
    var after = afterResult.model;
    var out = [];
    var oldLabels = shortLabels(before);
    var newLabels = shortLabels(after);
    if (before.sense !== after.sense) {
      out.push('目標方向：' + (before.sense === 'max' ? '最大化' : '最小化') + ' → ' + (after.sense === 'max' ? '最大化' : '最小化'));
    }
    var sameVariables = before.varNames.length === after.varNames.length;
    if (!sameVariables) {
      out.push('決策變數：' + oldLabels.join('、') + ' → ' + newLabels.join('、'));
    } else {
      newLabels.forEach(function (label, index) {
        if (label !== oldLabels[index]) {
          out.push('變數名稱：' + oldLabels[index] + ' → ' + label);
        }
      });
      after.c.forEach(function (value, index) {
        if (!sameNumber(before.c[index], value)) {
          out.push('目標係數 ' + newLabels[index] + '：' + fmtNumber(before.c[index]) + ' → ' + fmtNumber(value));
        }
      });
    }
    var used = {};
    after.constraints.forEach(function (constraint, index) {
      var label = constraint.label || '限制式' + (index + 1);
      var match = -1;
      before.constraints.forEach(function (old, oldIndex) {
        if (match < 0 && !used[oldIndex] && (old.label || '限制式' + (oldIndex + 1)) === label) {
          match = oldIndex;
        }
      });
      if (match < 0 && before.constraints[index] && !used[index] && !after.constraints.some(function (other) {
        return other.label === before.constraints[index].label;
      })) {
        match = index;
      }
      if (match < 0) {
        out.push('新增限制式「' + label + '」：' + constraintText(constraint, newLabels));
        return;
      }
      used[match] = true;
      var old = before.constraints[match];
      var oldLabel = old.label || '限制式' + (match + 1);
      if (oldLabel !== label) {
        out.push('限制式名稱：' + oldLabel + ' → ' + label);
      }
      if (sameVariables) {
        constraint.a.forEach(function (value, column) {
          if (!sameNumber(old.a[column], value)) {
            out.push('「' + label + '」中 ' + newLabels[column] + ' 的係數：' + fmtNumber(old.a[column]) + ' → ' + fmtNumber(value));
          }
        });
      } else {
        var oldText = constraintText(old, oldLabels);
        var newText = constraintText(constraint, newLabels);
        if (oldText !== newText) {
          out.push('「' + label + '」：' + oldText + ' → ' + newText);
        }
        return;
      }
      if (old.op !== constraint.op) {
        out.push('「' + label + '」的關係符號：' + OP_TEXT[old.op] + ' → ' + OP_TEXT[constraint.op]);
      }
      if (!sameNumber(old.b, constraint.b)) {
        out.push('「' + label + '」右端值：' + fmtNumber(old.b) + ' → ' + fmtNumber(constraint.b));
      }
    });
    before.constraints.forEach(function (old, index) {
      if (!used[index]) {
        out.push('刪除限制式「' + (old.label || '限制式' + (index + 1)) + '」');
      }
    });
    if (sameVariables) {
      after.varNames.forEach(function (name, index) {
        var oldType = before.binary[index] ? '0-1' : before.integer[index] ? '整數' : '連續';
        var newType = after.binary[index] ? '0-1' : after.integer[index] ? '整數' : '連續';
        if (oldType !== newType) {
          out.push(newLabels[index] + ' 的型態：' + oldType + ' → ' + newType);
        }
      });
    }
    return out;
  }

  /**
   * 送出一輪對話。history：之前的對話 [{ role: 'user'|'assistant', text }]；
   * context：{ problem: 原始題目, current: 目前的解析結果 }。
   * 回傳 Promise<{ reply, proposal, changes, aiSummary, rejected }>。
   */
  function chat(message, history, context, options) {
    var info = context || {};
    var current = info.current || null;
    var currentInput = modelToInput(current);
    var contextText = [
      '【原始題目】',
      info.problem ? String(info.problem) : '（使用者沒有提供題目文字）',
      '',
      '【目前模型】',
      currentInput ? JSON.stringify(currentInput) : '（尚未建立模型）',
      '',
      '【目前最佳解】',
      solutionSummary(current),
      '',
      '【使用者的問題】',
      String(message)
    ].join('\n');
    var turns = (history || [])
      .filter(function (turn) {
        return turn && turn.text;
      })
      .slice(-12)
      .map(function (turn) {
        return { role: turn.role === 'assistant' ? 'assistant' : 'user', text: turn.text };
      });
    turns.push({ role: 'user', text: contextText });
    /* 兩個服務都要求對話以使用者開頭、且使用者／助理交替（上一輪失敗時會連續兩則使用者訊息，合併起來） */
    while (turns.length && turns[0].role !== 'user') {
      turns.shift();
    }
    turns = turns.reduce(function (list, turn) {
      var last = list[list.length - 1];
      if (last && last.role === turn.role) {
        last.text += '\n\n' + turn.text;
      } else {
        list.push({ role: turn.role, text: turn.text });
      }
      return list;
    }, []);
    var opts = {};
    Object.keys(options || {}).forEach(function (key) {
      opts[key] = options[key];
    });
    opts.spec = { system: CHAT_SYSTEM, tool: CHAT_TOOL, turns: turns };
    return requestModel(message, opts).then(function (reply) {
      var input = reply.input || {};
      var answer = chatText(input.reply || '');
      var result = { reply: answer, proposal: null, changes: [], aiSummary: cleanList(input.change_summary), rejected: null, raw: input };
      var wantsChange = input.proposes_change === true || input.proposes_change === 'true';
      if (wantsChange && input.model && typeof input.model === 'object') {
        var proposal = toResult(input.model, { model: reply.model, usage: reply.usage, provider: reply.provider });
        if (proposal.ok) {
          result.proposal = proposal;
          result.changes = describeChanges(current, proposal);
        } else {
          result.rejected = proposal.warnings;
        }
      } else if (wantsChange) {
        result.rejected = ['AI 說要修改模型，但沒有附上修改後的模型。'];
      }
      if (!result.reply) {
        result.reply = result.proposal ? '我依照你的要求修改了模型。' : '（AI 沒有提供文字回答）';
      }
      return result;
    });
  }

  LPC.ai = {
    PROVIDERS: PROVIDERS,
    DEFAULT_PROVIDER: DEFAULT_PROVIDER,
    MODELS: MODELS,
    DEFAULT_MODEL: DEFAULT_MODEL,
    SYSTEM_PROMPT: SYSTEM_PROMPT,
    TOOL: TOOL,
    getSettings: getSettings,
    saveSettings: saveSettings,
    clearSettings: clearSettings,
    loadSettings: loadSettings,
    isConfigured: isConfigured,
    maskKey: maskKey,
    buildRequest: buildRequest,
    requestModel: requestModel,
    toResult: toResult,
    parse: parse,
    sameModel: sameModel,
    crossCheck: crossCheck,
    plainText: plainText,
    CHAT_TOOL: CHAT_TOOL,
    chat: chat,
    modelToInput: modelToInput,
    solutionSummary: solutionSummary,
    describeChanges: describeChanges
  };
})(typeof window !== 'undefined' ? window : globalThis);
