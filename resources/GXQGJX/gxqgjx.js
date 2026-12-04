// 广西轻工技师学院（YN 智慧校园）学生课表适配脚本
// 复用页面 Angular 运行时的同源接口：动态读取学生标识、选择学期、逐周合并整学期课程。
(async () => {
  const bp = window.shiguangBridgePromise;
  const bd = window.shiguangBridge;
  if (!bp || typeof bp.saveImportedCourses !== 'function') throw new Error('拾光桥未就绪，请重试');
  const toast = (msg) => {
    try { if (bd && typeof bd.showToast === 'function') bd.showToast(msg); } catch (_) {}
  };

  try {
    const angular = window.angular;
    if (!angular) throw new Error('未检测到教务页面 Angular 运行环境');
    const appRoot = document.querySelector('[ng-app]') || document.documentElement;
    const injector = angular.element(appRoot).injector() || angular.element(document.body).injector();
    if (!injector) throw new Error('无法读取教务页面运行状态，请重新打开课表页');

    const rootScope = injector.get('$rootScope');
    const studentId = rootScope.loginUserInfo &&
      rootScope.loginUserInfo.platformSysUserVO &&
      rootScope.loginUserInfo.platformSysUserVO.id;
    if (!studentId) throw new Error('未能从当前登录状态读取学生标识');

    const basePath = String(window.basePath || (() => {
      const path = location.pathname;
      const marker = path.indexOf('/pages/');
      return marker >= 0 ? path.slice(0, marker) : '';
    })()).replace(/\/$/, '');
    const http = injector.get('$http');

    const responseData = (response) => response && Object.prototype.hasOwnProperty.call(response, 'data')
      ? response.data
      : response;
    const assertResult = (value, label) => {
      if (!value || Number(value.status) !== 0) {
        throw new Error((value && value.message) || (label + '接口未返回有效数据'));
      }
      return value.result;
    };

    const terms = assertResult(responseData(await http.get(basePath + '/courseProcessMaintain/getPlatformSysTermVOList.htm', {
      params: { requestSource: 1 }
    })), '学期列表');
    if (!Array.isArray(terms) || !terms.length) throw new Error('没有读取到学期选项');

    const defaultIndex = Math.max(0, terms.findIndex((term) =>
      term.termStatus === '当前学期' || term.check === true || term.check === 1
    ));
    const selection = await bp.showSingleSelection(
      '选择导入学期', JSON.stringify(terms.map((term) => String(term.termName || term.termId))), defaultIndex
    );
    if (selection === null || selection === undefined || selection === -1 || selection === '-1') {
      toast('已取消导入');
      return;
    }
    let selectedIndex = Number.isInteger(selection) ? selection : -1;
    if (typeof selection === 'string' && /^\d+$/.test(selection)) selectedIndex = Number(selection);
    if (selectedIndex < 0 || selectedIndex >= terms.length) {
      const selectedText = typeof selection === 'object'
        ? String(selection.value || selection.termId || selection.label || selection.text || selection.name || '')
        : String(selection);
      selectedIndex = terms.findIndex((term) => term.termId === selectedText || term.termName === selectedText);
    }
    if (selectedIndex < 0 || selectedIndex >= terms.length) throw new Error('没有选择有效学期');
    const term = terms[selectedIndex];

    const post = async (path, body, label) => assertResult(responseData(await http.post(basePath + path, body)), label);

    const weekHeads = await post('/myTimeTable/queryTimeTableWeekTHead.htm', {
      termId: term.termId, studentId, requestSource: '2', containChecking: false
    }, '教学周历');
    if (!Array.isArray(weekHeads) || !weekHeads.length) throw new Error('没有读取到教学周历');

    const weeks = Array.from(new Set(weekHeads.map((item) => Number(item.week))))
      .filter((week) => Number.isInteger(week) && week > 0)
      .sort((a, b) => a - b);
    if (!weeks.length || weeks[0] !== 1) throw new Error('教学周历没有从第 1 周开始');
    for (let i = 0; i < weeks.length; i++) {
      if (weeks[i] !== i + 1) throw new Error('教学周历周次不连续，已停止以免漏课');
    }

    const weeklyResults = await Promise.all(weeks.map(async (week) => ({
      week,
      result: await post('/schoolTimetable/studentTimetable/getStudentTimetableData.htm', {
        termId: term.termId, week, studentId
      }, '第' + week + '周课表')
    })));

    const sectionTables = weeklyResults.map(({ week, result }) => {
      const groups = result && result.timeTableTimeTypeProcessVOList;
      if (!Array.isArray(groups) || !groups.length) throw new Error('第' + week + '周缺少节次时间表');
      const sections = [];
      groups.forEach((group, groupIndex) => {
        const periods = group && group.timePeriodProcessVOList;
        if (!Array.isArray(periods)) return;
        for (const period of periods) {
          const match = String(period.startEndTime || '').match(/^(\d{1,2}:\d{2})\s*[-~至]\s*(\d{1,2}:\d{2})$/);
          if (!match) throw new Error('节次时间格式无法识别：' + String(period.startEndTime || ''));
          sections.push({
            number: sections.length + 1,
            groupIndex,
            period,
            startTime: match[1].length === 4 ? '0' + match[1] : match[1],
            endTime: match[2].length === 4 ? '0' + match[2] : match[2]
          });
        }
      });
      return { week, result, sections };
    });

    const slots = sectionTables[0].sections.map((section) => ({
      number: section.number, startTime: section.startTime, endTime: section.endTime
    }));
    if (!slots.length) throw new Error('节次时间表为空');
    for (const table of sectionTables) {
      if (table.sections.length !== slots.length) throw new Error('不同周的节次数量不一致，已停止以免错排课程');
    }

    const dayMap = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 7, '天': 7 };
    const dayNumber = (label, fallback) => {
      const match = String(label || '').match(/周([一二三四五六日天])/);
      return match ? (dayMap[match[1]] || fallback) : fallback;
    };

    const weeklyCells = new Map();
    for (const table of sectionTables) {
      const dayNames = Array.isArray(table.result.weekDayNameList) ? table.result.weekDayNameList : [];
      for (const section of table.sections) {
        const cells = section.period && section.period.knobProcessVOList;
        if (!Array.isArray(cells)) continue;
        cells.forEach((cell, dayIndex) => {
          const day = dayNumber(dayNames[dayIndex], dayIndex + 1);
          if (day < 1 || day > 7) return;
          const details = cell && cell.detailVOList;
          if (!Array.isArray(details)) return;
          for (const detail of details) {
            const name = String(detail.courseName || '').trim();
            if (!name) continue;
            const teacher = String(detail.teacherNames || '').trim();
            const position = String(detail.classRoomNames || '').trim();
            const identity = JSON.stringify([name, teacher, position, day, table.week]);
            if (!weeklyCells.has(identity)) {
              weeklyCells.set(identity, { name, teacher, position, day, week: table.week, sections: new Map() });
            }
            weeklyCells.get(identity).sections.set(section.number, section.groupIndex);
          }
        });
      }
    }

    const merged = new Map();
    for (const occurrence of weeklyCells.values()) {
      const numbers = Array.from(occurrence.sections.keys()).sort((a, b) => a - b);
      if (!numbers.length) continue;
      let start = numbers[0];
      let end = numbers[0];
      let groupIndex = occurrence.sections.get(numbers[0]);
      // 同一大节内连续的节次合并，跨大节或断档分开
      const addRange = () => {
        const key = JSON.stringify([occurrence.name, occurrence.teacher, occurrence.position, occurrence.day, start, end]);
        if (!merged.has(key)) {
          merged.set(key, {
            name: occurrence.name, teacher: occurrence.teacher, position: occurrence.position,
            day: occurrence.day, startSection: start, endSection: end, weeks: new Set()
          });
        }
        merged.get(key).weeks.add(occurrence.week);
      };
      for (let i = 1; i < numbers.length; i++) {
        const current = numbers[i];
        const currentGroup = occurrence.sections.get(current);
        if (current === end + 1 && currentGroup === groupIndex) {
          end = current;
        } else {
          addRange();
          start = current;
          end = current;
          groupIndex = currentGroup;
        }
      }
      addRange();
    }

    const courses = Array.from(merged.values(), (course) => ({
      name: course.name,
      teacher: course.teacher,
      position: course.position,
      day: course.day,
      startSection: course.startSection,
      endSection: course.endSection,
      weeks: Array.from(course.weeks).sort((a, b) => a - b)
    })).sort((a, b) => a.day - b.day || a.startSection - b.startSection || a.name.localeCompare(b.name, 'zh'));
    if (!courses.length) throw new Error('整学期逐周课表未解析出课程');

    const saved = await bp.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('课程保存失败');

    // 学期配置只在拿到合法开学日期与总周数时写入
    const semesterStartDate = String(term.startDate || '').slice(0, 10);
    if (typeof bp.saveCourseConfig === 'function') {
      const config = { semesterTotalWeeks: weeks.length };
      if (/^\d{4}-\d{2}-\d{2}$/.test(semesterStartDate)) config.semesterStartDate = semesterStartDate;
      const savedConfig = await bp.saveCourseConfig(JSON.stringify(config));
      if (savedConfig === false || savedConfig === null) throw new Error('学期配置保存失败');
    }

    if (typeof bp.savePresetTimeSlots === 'function') {
      const savedSlots = await bp.savePresetTimeSlots(JSON.stringify(slots));
      if (savedSlots === false || savedSlots === null) throw new Error('作息保存失败');
    }

    toast('已导入 ' + courses.length + ' 门课程');
    if (bd && typeof bd.notifyTaskCompletion === 'function') await bd.notifyTaskCompletion();
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    toast('导入失败：' + message);
    throw error;
  }
})();
