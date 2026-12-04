// 海南医科大学（青果 jwglxt + CAS）整学期课表适配器
(async function main() {
  const BP = typeof shiguangBridgePromise !== 'undefined' ? await shiguangBridgePromise : null;
  const BD = typeof shiguangBridge !== 'undefined' ? shiguangBridge : null;

  function toast(msg) {
    if (BD && typeof BD.showToast === 'function') {
      try { BD.showToast(msg); } catch (e) {}
    }
  }

  async function alert(title, content, confirmText) {
    if (!BP || typeof BP.showAlert !== 'function') return true;
    return (await BP.showAlert(title, content, confirmText || '确定')) !== false;
  }

  // 只有一个选项时直接采用
  async function select(title, labels, def) {
    if (!labels.length) throw new Error('未找到可选项：' + title);
    if (labels.length === 1) return 0;
    if (!BP || typeof BP.showSingleSelection !== 'function') throw new Error('桥未就绪，请重试');
    const picked = await BP.showSingleSelection(title, JSON.stringify(labels), def);
    if (picked === null || picked === undefined) return null;
    const n = Number(picked);
    if (!isFinite(n) || n < 0) return null;
    return n < labels.length ? n : null;
  }

  async function saveJson(name, data, label) {
    if (!BP || typeof BP[name] !== 'function') throw new Error('桥未就绪，请重试');
    const ok = await BP[name](JSON.stringify(data));
    if (ok === false || ok === 'false' || ok === null) throw new Error(label + '保存失败');
  }

  function finish() {
    if (BD && typeof BD.notifyTaskCompletion === 'function') {
      try { BD.notifyTaskCompletion(); } catch (e) {}
    }
  }

  const ORIGIN = location.origin;
  const DAY_MAP = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 7, '天': 7 };

  function clean(s) {
    return String(s == null ? '' : s).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  }

  // 读取学年学期下拉框；静态页没有选项时用当前学年学期兜底
  async function fetchAcademicOptions() {
    const list = [];
    let current = '';
    try {
      const r = await fetch(ORIGIN + '/frame/desk/showLessonSchedule4User.action', { credentials: 'same-origin' });
      if (r.ok) {
        const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
        const sel = doc.querySelector('#xnxq');
        if (sel) {
          Array.prototype.forEach.call(sel.querySelectorAll('option'), function (o) {
            const value = (o.value || '').trim();
            const text = clean(o.textContent);
            if (value && text && !/^-{2,}/.test(text)) list.push({ value: value, text: text });
          });
        }
      }
    } catch (e) {}
    try {
      const r2 = await fetch(ORIGIN + '/jw/common/showYearTerm.action', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: ''
      });
      if (r2.ok) {
        const d = await r2.json();
        const xn = String(d.xn || '').trim();
        const xq = String(d.xqM || '').trim();
        current = xn + '-' + xq;
        if (!list.length && xn) {
          list.push({ value: current, text: xn + '-' + (Number(xn) + 1) + '学年' + (d.xqName || '') });
        }
      }
    } catch (e) {}
    if (!list.length) throw new Error('未读取到学年学期，请重新登录教务系统');
    let def = 0;
    for (let i = 0; i < list.length; i++) {
      if (list[i].value === current || list[i].value.replace(/,/g, '-') === current) { def = i; break; }
    }
    return { list: list, def: def };
  }

  async function chooseSemester() {
    const info = await fetchAcademicOptions();
    const idx = await select('选择学期', info.list.map(function (x) { return x.text; }), info.def);
    if (idx === null) return null;
    const chosen = info.list[idx];
    if (!chosen) throw new Error('学期选择无效');
    return chosen;
  }

  async function fetchSchedule(sem) {
    const parts = String(sem.value).split(/[-,\/]/);
    if (parts.length < 2) throw new Error('学期代码格式无法识别');
    const url = ORIGIN + '/frame/desk/showLessonScheduleInfosV14.action?xn=' + encodeURIComponent(parts[0]) + '&xq=' + encodeURIComponent(parts[1]);
    const r = await fetch(url, { credentials: 'same-origin' });
    if (!r.ok) throw new Error('课表接口请求失败（HTTP ' + r.status + '）');
    const html = await r.text();
    if (!html || html.indexOf('教学安排信息') < 0) throw new Error('课表接口未返回教学安排数据，请重新登录');
    return html;
  }

  // 节次时间来自课表单元格，如 1(08:00-08:40)
  function fetchTimeSlots(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const slots = [];
    Array.prototype.forEach.call(doc.querySelectorAll('td.kb-content'), function (td) {
      const m = clean(td.textContent).match(/^(\d{1,2})\s*\(\s*(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})\s*\)$/);
      if (!m) return;
      const n = Number(m[1]);
      if (n >= 1 && n <= 20) slots.push({ number: n, startTime: m[2], endTime: m[3] });
    });
    slots.sort(function (a, b) { return a.number - b.number; });
    const seen = {};
    return slots.filter(function (s) {
      if (seen[s.number]) return false;
      seen[s.number] = 1;
      return true;
    });
  }

  // 周次展开，限制在 1-30
  function expandWeeks(raw) {
    const out = {};
    String(raw || '').replace(/第|周/g, '').split(/[,，、;；]/).forEach(function (part) {
      let p = clean(part), onlyOdd = false, onlyEven = false;
      if (p.indexOf('单') >= 0) { onlyOdd = true; p = p.replace(/单/g, ''); }
      if (p.indexOf('双') >= 0) { onlyEven = true; p = p.replace(/双/g, ''); }
      p = p.replace(/[（）()]/g, '');
      const range = p.match(/^(\d+)\s*[-—~至]\s*(\d+)$/);
      if (range) {
        for (let w = Number(range[1]); w <= Number(range[2]); w++) add(w);
      } else if (/^\d+$/.test(p)) {
        add(Number(p));
      }
      function add(w) {
        if (w < 1 || w > 30) return;
        if (onlyOdd && w % 2 === 0) return;
        if (onlyEven && w % 2 === 1) return;
        out[w] = 1;
      }
    });
    return Object.keys(out).map(Number).sort(function (a, b) { return a - b; });
  }

  function normalizeCourses(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const raw = [];
    let bad = 0;
    Array.prototype.forEach.call(doc.querySelectorAll('#lessonSchedule-content div.weeklesson'), function (div) {
      let cur = null;
      function flush() {
        if (!cur) return;
        const m = clean(cur.time).match(/\[([^\]]+)\]\s*([一二三四五六日天])\s*\[(\d+)\s*(?:-\s*(\d+))?\s*节\]/);
        const weeks = m ? expandWeeks(m[1]) : [];
        const day = m ? DAY_MAP[m[2]] : 0;
        const s = m ? Number(m[3]) : 0;
        const e = m && m[4] ? Number(m[4]) : s;
        if (!cur.name || cur.name === 'null' || day < 1 || day > 7 ||
            s < 1 || s > 20 || e < s || e > 20 || !weeks.length) {
          bad++;
          cur = null;
          return;
        }
        raw.push({
          name: cur.name,
          teacher: cur.teacher === 'null' ? '' : cur.teacher,
          position: cur.position === 'null' ? '' : cur.position,
          day: day,
          startSection: s,
          endSection: e,
          weeks: weeks
        });
        cur = null;
      }
      Array.prototype.forEach.call(div.querySelectorAll('li'), function (li) {
        const t = clean(li.textContent);
        const b = li.querySelector('b');
        const v = b ? clean(b.textContent) : '';
        if (t.indexOf('课程名称') === 0) { flush(); cur = { name: v, teacher: '', time: '', position: '' }; }
        else if (!cur) return;
        else if (t.indexOf('任课教师') === 0) cur.teacher = v;
        else if (t.indexOf('上课时间') === 0) cur.time = v;
        else if (t.indexOf('上课地点') === 0) cur.position = v;
      });
      flush();
    });

    // 阶段一：同课同周次且节次连续，合并连堂
    const baseKey = function (c) { return [c.name, c.teacher, c.position, c.day, c.weeks.join(',')].join('|'); };
    const stage1 = [];
    raw.forEach(function (c) {
      let hit = null;
      for (let i = 0; i < stage1.length; i++) {
        if (baseKey(stage1[i]) === baseKey(c) && stage1[i].endSection + 1 === c.startSection) {
          hit = stage1[i];
          break;
        }
      }
      if (hit) hit.endSection = c.endSection;
      else stage1.push(c);
    });

    // 阶段二：同课同节次，周次取并集
    const map = new Map();
    stage1.forEach(function (c) {
      const k = [c.name, c.teacher, c.position, c.day, c.startSection, c.endSection].join('|');
      if (map.has(k)) {
        const e = map.get(k);
        const all = {};
        e.weeks.concat(c.weeks).forEach(function (w) { all[w] = 1; });
        e.weeks = Object.keys(all).map(Number).sort(function (a, b) { return a - b; });
      } else {
        map.set(k, c);
      }
    });
    return { courses: Array.from(map.values()), skipped: bad };
  }

  async function runImportFlow() {
    const sem = await chooseSemester();
    if (!sem) { toast('已取消，未导入'); return; }

    toast('正在读取课表…');
    const html = await fetchSchedule(sem);
    const timeSlots = fetchTimeSlots(html);
    const result = normalizeCourses(html);
    if (!result.courses.length) {
      throw new Error('整学期课表解析后为空（跳过 ' + result.skipped + ' 条）');
    }

    let tip = '学期：' + sem.text + '，课程 ' + result.courses.length + ' 条';
    if (result.skipped) tip += '，跳过 ' + result.skipped + ' 条信息不全';
    if (timeSlots.length) tip += '，作息 ' + timeSlots.length + ' 节';
    const ok = await alert('确认导入', tip + '。是否继续？', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await saveJson('saveImportedCourses', result.courses, '课程');
    if (timeSlots.length) await saveJson('savePresetTimeSlots', timeSlots, '作息');

    toast('已导入 ' + result.courses.length + ' 门课程' +
      (result.skipped ? '，跳过 ' + result.skipped + ' 条' : ''));
    finish();
  }

  try {
    await runImportFlow();
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    await alert('导入失败', msg, '知道了');
    toast('导入失败：' + msg);
  }
})();
