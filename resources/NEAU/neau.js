// 东北农业大学（正方教务）课表适配脚本
// 通过学校 WebVPN 登录教务后运行；接口路径按当前页面前缀拼接，兼容 WebVPN 的跳转前缀。
(async () => {
  const bp = window.shiguangBridgePromise;
  const bd = window.shiguangBridge;
  if (!bp || typeof bp.saveImportedCourses !== 'function') throw new Error('拾光桥未就绪，请重试');
  const toast = (msg) => {
    try { if (bd && typeof bd.showToast === 'function') bd.showToast(msg); } catch (_) {}
  };

  // WebVPN 会把教务页面挂在前缀下（如 /https/<token>/student/...），按页面路径截出前缀
  const marker = location.pathname.indexOf('/student/');
  const base = marker >= 0 ? location.pathname.slice(0, marker) : '';

  const formatTime = (value) => {
    const match = /^(\d{2}):?(\d{2})$/.exec(String(value == null ? '' : value).trim());
    if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) throw new Error('教务作息时间格式异常');
    return match[1] + ':' + match[2];
  };

  try {
    const response = await fetch(base + '/student/courseSelect/thisSemesterCurriculum/ajaxStudentSchedule/callback', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'X-Requested-With': 'XMLHttpRequest', 'Accept': 'application/json' }
    });
    if (!response.ok) throw new Error('课表查询失败（HTTP ' + response.status + '）');
    const data = await response.json();
    if (!Array.isArray(data.dateList) || !Array.isArray(data.jcsjbs)) {
      throw new Error('课表或节次数据格式异常，请确认已登录并打开本学期课表');
    }

    const timeSlots = data.jcsjbs.map((row) => ({
      number: Number(row.jc),
      startTime: formatTime(row.kssj),
      endTime: formatTime(row.jssj)
    })).sort((a, b) => a.number - b.number);
    if (!timeSlots.length || timeSlots.some((slot, index) => slot.number !== index + 1 || slot.startTime >= slot.endTime)) {
      throw new Error('教务作息缺少节次或起止时间异常');
    }

    const merged = new Map();
    for (const group of data.dateList) {
      for (const course of group.selectCourseList || []) {
        for (const meeting of course.timeAndPlaceList || []) {
          const name = String(course.courseName || meeting.coureName || '').trim();
          const day = Number(meeting.classDay);
          const startSection = Number(meeting.classSessions);
          const duration = Number(meeting.continuingSession);
          const endSection = startSection + duration - 1;
          const mask = String(meeting.classWeek || '').trim();
          if (!name || !Number.isInteger(day) || day < 1 || day > 7 ||
              !Number.isInteger(startSection) || startSection < 1 || !Number.isInteger(duration) ||
              duration < 1 || endSection > timeSlots.length || !/^[01]+$/.test(mask)) {
            throw new Error('教务排课字段不完整（' + (name || '课程名称缺失') + '）');
          }
          const weeks = Array.from(mask, (flag, index) => (flag === '1' ? index + 1 : 0)).filter((week) => week > 0);
          if (!weeks.length) continue;
          const teacher = String(meeting.courseTeacher || course.attendClassTeacher || '').replace(/\*/g, '').trim();
          const position = [meeting.campusName, meeting.teachingBuildingName, meeting.classroomName]
            .map((value) => String(value == null ? '' : value).trim()).filter(Boolean).join(' ');
          const key = JSON.stringify([name, teacher, position, day, startSection, endSection]);
          if (!merged.has(key)) {
            merged.set(key, { name, teacher, position, day, startSection, endSection, isCustomTime: false, weeks: new Set() });
          }
          const entry = merged.get(key);
          for (const week of weeks) entry.weeks.add(week);
        }
      }
    }

    const courses = Array.from(merged.values(), (course) => ({
      ...course,
      weeks: Array.from(course.weeks).sort((a, b) => a - b)
    }));
    if (!courses.length) throw new Error('当前学期没有可导入的排课');

    const saved = await bp.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('课程保存失败');
    if (typeof bp.savePresetTimeSlots !== 'function') throw new Error('拾光桥不支持作息保存');
    const savedSlots = await bp.savePresetTimeSlots(JSON.stringify(timeSlots));
    if (savedSlots === false || savedSlots === null) throw new Error('作息保存失败');
    toast('已导入 ' + courses.length + ' 门课程');
    if (bd && typeof bd.notifyTaskCompletion === 'function') bd.notifyTaskCompletion();
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    toast('导入失败：' + message);
    throw error;
  }
})();
