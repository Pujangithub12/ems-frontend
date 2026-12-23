import { daysBetween, flatten, hasDates, isMilestone, rollup, toISO, type PTask } from "./planner";

/**
 * Schedule → Microsoft Project XML (MSPDI), the format Microsoft Project opens directly (File → Open → .xml) and
 * saves to .mpp from there. (.mpp itself is a closed binary format that can't be written outside Project.)
 *
 * The planner counts durations in calendar days (a 3-day task Mon–Wed, a 10-day task runs through the weekend),
 * while Project's default calendar skips weekends. So the file carries its own 7-day working calendar (8h days,
 * 08:00–12:00 and 13:00–17:00) and uses it as the project calendar — dates and durations open exactly as in EMS.
 *
 * Tasks are auto-scheduled with a "Start No Earlier Than" constraint at their EMS start date, so they keep their
 * dates while their dependency links (FS/SS/FF/SF + lag) stay live in Project. Groups become summary tasks; status
 * isn't a Project field, so it's carried by % complete. Element order follows the MSPDI schema.
 */

const MINUTES_PER_DAY = 480;
const DAY_START = "08:00:00";
const DAY_END = "17:00:00";

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
// Characters XML 1.0 doesn't allow at all (control characters other than tab/newline/CR).
const clean = (s: string) => esc(s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ""));

const el = (name: string, value: string | number) => `<${name}>${typeof value === "number" ? value : clean(value)}</${name}>`;
const duration = (days: number) => `PT${Math.max(0, days) * (MINUTES_PER_DAY / 60)}H0M0S`;
const startOf = (date: string) => `${date}T${DAY_START}`;
const finishOf = (date: string) => `${date}T${DAY_END}`;

/** Calendar days a task spans, counting both ends (a one-day task = 1, a milestone = 0). */
const spanDays = (start: string, end: string) => daysBetween(start, end) + 1;

/** Project's link types: 0 = FF, 1 = FS, 2 = SF, 3 = SS. */
const LINK_TYPE: Record<string, number> = { FF: 0, FS: 1, SF: 2, SS: 3 };

function calendarXml() {
  const workingTimes =
    `<WorkingTimes><WorkingTime><FromTime>08:00:00</FromTime><ToTime>12:00:00</ToTime></WorkingTime>` +
    `<WorkingTime><FromTime>13:00:00</FromTime><ToTime>17:00:00</ToTime></WorkingTime></WorkingTimes>`;
  const days = [1, 2, 3, 4, 5, 6, 7].map((d) => `<WeekDay><DayType>${d}</DayType><DayWorking>1</DayWorking>${workingTimes}</WeekDay>`).join("");
  return (
    `<Calendars><Calendar><UID>1</UID><Name>EMS 7-day week</Name><IsBaseCalendar>1</IsBaseCalendar>` +
    `<BaseCalendarUID>-1</BaseCalendarUID><WeekDays>${days}</WeekDays></Calendar></Calendars>`
  );
}

export function scheduleToMsProjectXml(tasks: PTask[], projectName: string): string {
  const rows = flatten(rollup(tasks));
  const uidOf = new Map<string, number>();
  rows.forEach((r, i) => uidOf.set(r.task.id, i + 1));

  const dated = rows.map((r) => r.task).filter(hasDates);
  const projectStart = dated.length ? dated.map((t) => t.startDate).sort()[0]! : toISO(new Date());
  const projectFinish = dated.length ? [...dated.map((t) => t.endDate)].sort().reverse()[0]! : projectStart;
  const now = new Date().toISOString().slice(0, 19);

  const taskXml = rows.map(({ task: t, depth, wbs, hasChildren }) => {
    const uid = uidOf.get(t.id)!;
    const milestone = isMilestone(t) && !hasChildren;
    const parts: string[] = [
      el("UID", uid),
      el("ID", uid),
      el("Name", t.name || "(untitled)"),
      el("Type", 1), // fixed duration: the duration is what the planner sets
      el("IsNull", 0),
      el("CreateDate", now),
      el("WBS", wbs),
      el("OutlineNumber", wbs),
      el("OutlineLevel", depth + 1),
      el("Priority", 500),
    ];
    if (hasDates(t)) {
      const days = milestone ? 0 : spanDays(t.startDate, t.endDate);
      parts.push(
        el("Start", startOf(t.startDate)),
        el("Finish", milestone ? startOf(t.startDate) : finishOf(t.endDate)),
        el("Duration", duration(days)),
      );
    } else {
      // No dates in EMS yet: a 1-day estimate at the project start, flagged "estimated" (the "?" in Project).
      parts.push(el("Start", startOf(projectStart)), el("Finish", finishOf(projectStart)), el("Duration", duration(milestone ? 0 : 1)));
    }
    parts.push(
      el("DurationFormat", 7), // days
      el("Estimated", hasDates(t) ? 0 : 1),
      el("Milestone", milestone ? 1 : 0),
      el("Summary", hasChildren ? 1 : 0),
    );
    if (!hasChildren) parts.push(el("PercentComplete", Math.round(Math.max(0, Math.min(100, t.progress)))));
    if (!hasChildren && hasDates(t)) {
      parts.push(el("ConstraintType", 4), el("ConstraintDate", startOf(t.startDate))); // Start No Earlier Than
    } else {
      parts.push(el("ConstraintType", 0)); // As Soon As Possible
    }
    if (t.notes?.trim()) parts.push(el("Notes", t.notes));
    for (const dep of t.dependencies ?? []) {
      const pred = uidOf.get(dep.id);
      if (!pred || pred === uid) continue;
      parts.push(
        `<PredecessorLink>${el("PredecessorUID", pred)}${el("Type", LINK_TYPE[dep.type] ?? 1)}<CrossProject>0</CrossProject>` +
          `${el("LinkLag", Math.round((dep.lag || 0) * MINUTES_PER_DAY * 10))}${el("LagFormat", 7)}</PredecessorLink>`,
      );
    }
    if (t.baselineStart && t.baselineEnd) {
      const days = milestone ? 0 : spanDays(t.baselineStart, t.baselineEnd);
      parts.push(
        `<Baseline>${el("Number", 0)}${el("Start", startOf(t.baselineStart))}` +
          `${el("Finish", milestone ? startOf(t.baselineStart) : finishOf(t.baselineEnd))}${el("Duration", duration(days))}${el("DurationFormat", 7)}</Baseline>`,
      );
    }
    parts.push(el("Active", 1), el("Manual", 0));
    return `<Task>${parts.join("")}</Task>`;
  });

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Project xmlns="http://schemas.microsoft.com/project">` +
    el("SaveVersion", 14) +
    el("Name", `${projectName}.xml`) +
    el("Title", projectName) +
    el("CreationDate", now) +
    el("ScheduleFromStart", 1) +
    el("StartDate", startOf(projectStart)) +
    el("FinishDate", finishOf(projectFinish)) +
    el("CalendarUID", 1) +
    el("DefaultStartTime", DAY_START) +
    el("DefaultFinishTime", DAY_END) +
    el("MinutesPerDay", MINUTES_PER_DAY) +
    el("MinutesPerWeek", MINUTES_PER_DAY * 7) +
    el("DaysPerMonth", 30) +
    el("DurationFormat", 7) +
    calendarXml() +
    `<Tasks>${taskXml.join("")}</Tasks>` +
    `</Project>\n`
  );
}
