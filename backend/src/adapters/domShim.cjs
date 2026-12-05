/**
 * DOM & Browser globals shim for headless Node.js execution of client-side scripts
 * Tier 1: Lightweight DOM Simulation (does not generate actual graphical pixels)
 */

global.__SSS_DOM_AUDIT__ = {
  tier: 'TIER1_DOM_SIMULATION',
  mockedApis: [
    'window',
    'navigator',
    'document',
    'document.querySelector',
    'document.querySelectorAll',
    'document.addEventListener',
    'HTMLCanvasElement.getContext("2d")',
    'localStorage',
  ],
  invokedApis: [],
  canvasInvocations: [],
  canvasMocked: false,
};

const recordInvoke = (apiName) => {
  if (!global.__SSS_DOM_AUDIT__.invokedApis.includes(apiName)) {
    global.__SSS_DOM_AUDIT__.invokedApis.push(apiName);
  }
};

const recordCanvasCall = (method) => {
  global.__SSS_DOM_AUDIT__.canvasMocked = true;
  if (!global.__SSS_DOM_AUDIT__.canvasInvocations.includes(method)) {
    global.__SSS_DOM_AUDIT__.canvasInvocations.push(method);
  }
};

if (typeof global.window === 'undefined') {
  global.window = global;
}

if (typeof global.navigator === 'undefined') {
  global.navigator = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) SSS-Agent/1.0' };
}

if (typeof global.document === 'undefined') {
  const createMockElement = (tag = 'div', id = '') => {
    const el = {
      tagName: tag.toUpperCase(),
      id: id || '',
      className: '',
      classList: {
        add: () => { recordInvoke('classList.add'); },
        remove: () => { recordInvoke('classList.remove'); },
        toggle: () => { recordInvoke('classList.toggle'); },
        contains: () => false,
      },
      style: {},
      dataset: {},
      innerText: '',
      innerHTML: '',
      textContent: '',
      value: '',
      disabled: false,
      addEventListener: (evt, cb) => {
        recordInvoke(`addEventListener:${evt}`);
        if (!el._listeners) el._listeners = {};
        if (!el._listeners[evt]) el._listeners[evt] = [];
        el._listeners[evt].push(cb);
      },
      removeEventListener: () => {},
      dispatchEvent: (evt) => {
        const type = typeof evt === 'string' ? evt : evt.type;
        (el._listeners?.[type] || []).forEach(cb => {
          try { cb(evt); } catch {}
        });
      },
      click: () => {
        recordInvoke('click');
        el.dispatchEvent({ type: 'click', target: el });
      },
      setAttribute: (k, v) => { el[k] = v; },
      getAttribute: (k) => el[k] || '',
      appendChild: (c) => c,
      removeChild: (c) => c,
      getContext: (type = '2d') => {
        recordInvoke(`getContext:${type}`);
        recordCanvasCall(`getContext:${type}`);
        return {
          fillRect: (...args) => { recordCanvasCall('fillRect'); },
          clearRect: (...args) => { recordCanvasCall('clearRect'); },
          getImageData: () => {
            recordCanvasCall('getImageData');
            return { data: new Uint8ClampedArray(4) };
          },
          putImageData: () => { recordCanvasCall('putImageData'); },
          beginPath: () => { recordCanvasCall('beginPath'); },
          closePath: () => { recordCanvasCall('closePath'); },
          moveTo: () => { recordCanvasCall('moveTo'); },
          lineTo: () => { recordCanvasCall('lineTo'); },
          stroke: () => { recordCanvasCall('stroke'); },
          fill: () => { recordCanvasCall('fill'); },
          measureText: (txt = '') => {
            recordCanvasCall('measureText');
            return { width: txt.length * 8 };
          },
          fillText: () => { recordCanvasCall('fillText'); },
          strokeText: () => { recordCanvasCall('strokeText'); },
          drawImage: () => { recordCanvasCall('drawImage'); },
          save: () => { recordCanvasCall('save'); },
          restore: () => { recordCanvasCall('restore'); },
        };
      },
      querySelector: (sel) => {
        recordInvoke(`querySelector:${sel}`);
        return createMockElement('div', sel.replace(/^[.#]/, ''));
      },
      querySelectorAll: (sel) => {
        recordInvoke(`querySelectorAll:${sel}`);
        return Array.from({ length: 9 }, (_, i) => createMockElement('div', `box-${i}`));
      },
    };
    return el;
  };

  const dummyBody = createMockElement('body');

  global.document = {
    readyState: 'complete',
    body: dummyBody,
    head: createMockElement('head'),
    documentElement: createMockElement('html'),
    getElementById: (id) => {
      recordInvoke(`getElementById:${id}`);
      return createMockElement('div', id);
    },
    getElementsByClassName: (cls) => {
      recordInvoke(`getElementsByClassName:${cls}`);
      return [createMockElement('div')];
    },
    getElementsByTagName: (t) => {
      recordInvoke(`getElementsByTagName:${t}`);
      return [createMockElement(t)];
    },
    querySelector: (sel) => {
      recordInvoke(`document.querySelector:${sel}`);
      return createMockElement('div', sel.replace(/^[.#]/, ''));
    },
    querySelectorAll: (sel) => {
      recordInvoke(`document.querySelectorAll:${sel}`);
      return Array.from({ length: 9 }, (_, i) => createMockElement('div', `box-${i}`));
    },
    createElement: (tag) => {
      recordInvoke(`document.createElement:${tag}`);
      return createMockElement(tag);
    },
    addEventListener: (evt, cb) => {
      recordInvoke(`document.addEventListener:${evt}`);
      if (evt === 'DOMContentLoaded') {
        setTimeout(() => { try { cb({ type: evt }); } catch {} }, 10);
      }
    },
    removeEventListener: () => {},
  };
}

if (typeof global.localStorage === 'undefined') {
  const store = {};
  global.localStorage = {
    getItem: (k) => { recordInvoke('localStorage.getItem'); return store[k] ?? null; },
    setItem: (k, v) => { recordInvoke('localStorage.setItem'); store[k] = String(v); },
    removeItem: (k) => { recordInvoke('localStorage.removeItem'); delete store[k]; },
    clear: () => { recordInvoke('localStorage.clear'); for (const k in store) delete store[k]; },
  };
}

// Dump audit payload on exit for the parent process
if (typeof process !== 'undefined' && process.on) {
  process.on('exit', () => {
    try {
      console.log(`[SSS_DOM_AUDIT] ${JSON.stringify(global.__SSS_DOM_AUDIT__)}`);
    } catch {}
  });
}
