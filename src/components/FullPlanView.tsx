import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Check,
  ClipboardList,
  Copy,
  FileText,
  Printer,
  ChevronDown,
  ChevronUp,
  Info,
} from 'lucide-react';
import { addDays, format, parseISO } from 'date-fns';
import { Program, WEAKPOINT_MAPPING } from '../data/programs';
import { ScheduleDay, WeeklySchedule, WorkoutItem } from '../types';

interface FullPlanViewProps {
  schedule: WeeklySchedule;
  program: Program | undefined;
  weakpointFocus: string | null;
  programStartDate: string;
  dayMapping: Record<string, string>;
  daysOrder: string[];
  totalCycles: number;
  cycleLength: number;
}

interface ResolvedExercise {
  id: string;
  name: string;
  target: string;
  sets: string;
  reps: string | number;
  weight: string;
  notes?: string;
  isWarmup: boolean;
}

interface ResolvedDay {
  dayKey: string;
  label: string;
  isRest: boolean;
  exercises: ResolvedExercise[];
}

interface ResolvedWeek {
  weekNumber: number;
  dateRangeLabel: string | null;
  days: ResolvedDay[];
  totalExercises: number;
  totalSets: number;
  matchesPreviousWeek: boolean;
}

function isWarmupExercise(name: string): boolean {
  return /warm[\s-]?up/i.test(name.trim());
}

function parseSetsCount(sets: string): number {
  const num = parseInt(String(sets || '').trim(), 10);
  return isNaN(num) || num < 0 ? 0 : num;
}

function getWeekDateRange(
  startDateStr: string,
  weekNumber: number,
  cycleLength: number
): string | null {
  if (!startDateStr) return null;
  try {
    const base = parseISO(startDateStr);
    if (isNaN(base.getTime())) return null;
    const start = addDays(base, (weekNumber - 1) * cycleLength);
    const end = addDays(start, Math.max(0, cycleLength - 1));
    return `${format(start, 'MMM d')} – ${format(end, 'MMM d')}`;
  } catch {
    return null;
  }
}

export const FullPlanView: React.FC<FullPlanViewProps> = ({
  schedule,
  program,
  weakpointFocus,
  programStartDate,
  dayMapping,
  daysOrder,
  totalCycles,
  cycleLength,
}) => {
  const [selectedWeekFilter, setSelectedWeekFilter] = useState<'ALL' | number>('ALL');
  const [showWarmups, setShowWarmups] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
  const [copied, setCopied] = useState(false);
  const [collapsedWeeks, setCollapsedWeeks] = useState<Record<number, boolean>>({});

  const resolvedWeeks = useMemo<ResolvedWeek[]>(() => {
    const scheduleWeekNums = Object.keys(schedule || {})
      .map((k) => Number(k))
      .filter((n) => !isNaN(n) && n > 0)
      .sort((a, b) => a - b);

    const hasScheduleExercises = scheduleWeekNums.some((w) =>
      (schedule[w] || []).some((d) => (d.exercises || []).length > 0)
    );

    const weekCount = Math.max(
      totalCycles || 0,
      program?.totalWeeks || 0,
      scheduleWeekNums.length > 0 ? scheduleWeekNums[scheduleWeekNums.length - 1] : 0,
      1
    );

    const activeDays = daysOrder.slice(0, Math.max(1, cycleLength || daysOrder.length));
    const dayLabels = program?.dayLabels || {};
    const weeksList: ResolvedWeek[] = [];
    let prevSignature = '';

    for (let w = 1; w <= weekCount; w++) {
      let sourceDays: ScheduleDay[] = [];

      if (hasScheduleExercises && Array.isArray(schedule[w]) && schedule[w].length > 0) {
        sourceDays = schedule[w];
      } else if (program) {
        let weekData: { days: Record<string, any[]> } | null = null;
        for (const range of Object.keys(program.weeks || {})) {
          const parts = range.split('-').map(Number);
          const start = parts[0];
          const end = parts[1];
          if (end ? w >= start && w <= end : w === start) {
            weekData = program.weeks[range];
            break;
          }
        }
        if (!weekData) {
          const firstRange = Object.keys(program.weeks || {})[0];
          weekData = firstRange ? program.weeks[firstRange] : null;
        }

        sourceDays = activeDays.map((day) => {
          const mappedDay = dayMapping[day] || day;
          const baseExercises = weekData?.days?.[mappedDay] || [];
          const mappedExercises: WorkoutItem[] = baseExercises.map((ex, idx) => {
            let updatedEx = { ...ex };
            if (weakpointFocus && WEAKPOINT_MAPPING[weakpointFocus]) {
              if (ex.name === 'Weak Point Exercise 1') {
                updatedEx = { ...updatedEx, ...WEAKPOINT_MAPPING[weakpointFocus].ex1 };
              } else if (ex.name === 'Weak Point Exercise 2 (optional)') {
                updatedEx = { ...updatedEx, ...WEAKPOINT_MAPPING[weakpointFocus].ex2 };
              }
            }
            return {
              id: `plan-${w}-${day}-${idx}`,
              name: updatedEx.name,
              target: updatedEx.target,
              weight: updatedEx.weight,
              reps: updatedEx.reps,
              sets: updatedEx.sets,
              notes: updatedEx.notes,
              completed: false,
            };
          });
          return { day, exercises: mappedExercises };
        });
      }

      const days: ResolvedDay[] = activeDays.map((dayKey) => {
        const found = sourceDays.find((d) => d.day === dayKey);
        const mappedDayKey = dayMapping[dayKey] || dayKey;
        const label =
          dayLabels[mappedDayKey] ||
          dayLabels[dayKey] ||
          (found && found.exercises.length === 0 ? 'REST' : 'Training');

        const rawExercises = found?.exercises || [];
        const allExercises: ResolvedExercise[] = rawExercises.map((ex, idx) => ({
          id: ex.id || `${w}-${dayKey}-${idx}`,
          name: ex.name,
          target: ex.target || '',
          sets: String(ex.sets ?? ''),
          reps: ex.reps ?? '',
          weight: ex.weight || '',
          notes: ex.notes,
          isWarmup: isWarmupExercise(ex.name),
        }));

        const visibleExercises = showWarmups
          ? allExercises
          : allExercises.filter((ex) => !ex.isWarmup);

        const isRest =
          label.toUpperCase() === 'REST' || allExercises.length === 0;

        return {
          dayKey,
          label,
          isRest,
          exercises: visibleExercises,
        };
      });

      const signature = JSON.stringify(
        days.map((d) => ({
          dayKey: d.dayKey,
          label: d.label,
          ex: d.exercises.map((e) => [e.name, e.sets, e.reps, e.weight]),
        }))
      );

      const matchesPreviousWeek = w > 1 && signature === prevSignature;
      prevSignature = signature;

      let totalExercises = 0;
      let totalSets = 0;
      days.forEach((d) => {
        d.exercises.forEach((ex) => {
          if (!ex.isWarmup) {
            totalExercises += 1;
            totalSets += parseSetsCount(ex.sets);
          }
        });
      });

      weeksList.push({
        weekNumber: w,
        dateRangeLabel: getWeekDateRange(programStartDate, w, cycleLength),
        days,
        totalExercises,
        totalSets,
        matchesPreviousWeek,
      });
    }

    return weeksList;
  }, [
    schedule,
    program,
    weakpointFocus,
    programStartDate,
    dayMapping,
    daysOrder,
    totalCycles,
    cycleLength,
    showWarmups,
  ]);

  const visibleWeeks = useMemo(() => {
    if (selectedWeekFilter === 'ALL') return resolvedWeeks;
    return resolvedWeeks.filter((w) => w.weekNumber === selectedWeekFilter);
  }, [resolvedWeeks, selectedWeekFilter]);

  const buildPlainTextSheet = () => {
    const title = program ? `${program.name} — Full Workout Plan` : 'Custom Workout Plan';
    const metaParts = [
      `${resolvedWeeks.length} Weeks`,
      `${cycleLength}-Day Cycle`,
      weakpointFocus ? `Weakpoint Focus: ${weakpointFocus}` : null,
    ].filter(Boolean);

    const lines: string[] = [title, metaParts.join(' | '), ''];

    visibleWeeks.forEach((week) => {
      const header = week.dateRangeLabel
        ? `WEEK ${week.weekNumber} (${week.dateRangeLabel})`
        : `WEEK ${week.weekNumber}`;
      lines.push(`=== ${header} ===`);

      week.days.forEach((day) => {
        if (day.isRest) {
          lines.push(`  ${day.dayKey}: REST`);
          return;
        }
        lines.push(`  ${day.dayKey} — ${day.label}`);
        day.exercises.forEach((ex, idx) => {
          const rx = [
            ex.sets ? `${ex.sets} sets` : null,
            ex.reps ? `${ex.reps} reps` : null,
            ex.weight ? `${ex.weight}` : null,
          ]
            .filter(Boolean)
            .join(' × ');
          const targetSuffix = ex.target ? ` [${ex.target}]` : '';
          lines.push(`    ${idx + 1}. ${ex.name}${targetSuffix} — ${rx}`);
          if (showNotes && ex.notes) {
            lines.push(`       Note: ${ex.notes}`);
          }
        });
      });

      lines.push('');
    });

    return lines.join('\n');
  };

  const handleCopyText = async () => {
    const text = buildPlainTextSheet();
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const el = document.createElement('textarea');
        el.value = text;
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      const el = document.createElement('textarea');
      el.value = text;
      el.style.position = 'fixed';
      el.style.opacity = '0';
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };

  const toggleWeekCollapsed = (weekNumber: number) => {
    setCollapsedWeeks((prev) => ({
      ...prev,
      [weekNumber]: !prev[weekNumber],
    }));
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.15 }}
      className="max-w-6xl mx-auto space-y-5 sm:space-y-6 pb-8 print:max-w-none print:space-y-4 print:text-black"
    >
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-end border-b border-white/10 pb-4 sm:pb-5 gap-4 print:border-black/20">
        <div>
          <span className="font-label text-primary-container text-xs sm:text-sm tracking-[0.28em] uppercase print:text-black">
            Printable Reference Sheet
          </span>
          <h1 className="font-sans font-bold text-2xl sm:text-3xl md:text-4xl text-on-surface mt-1 print:text-black">
            Full Workout Cycle
          </h1>
          <p className="text-xs sm:text-sm text-on-surface-variant mt-1 print:text-neutral-700">
            {program ? program.name : 'Custom Schedule'} · {resolvedWeeks.length} Weeks ({cycleLength}-day cycle)
            {weakpointFocus ? ` · Focus: ${weakpointFocus}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto print:hidden">
          <button
            type="button"
            onClick={handleCopyText}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-3.5 py-2.5 text-xs sm:text-sm font-sans font-semibold bg-surface-container-low border border-white/10 hover:border-primary-container/40 text-on-surface rounded-xl transition-all min-h-[40px]"
          >
            {copied ? (
              <>
                <Check className="w-4 h-4 text-emerald-400" />
                <span className="text-emerald-400">Copied Sheet</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4 text-primary-container" />
                <span>Copy Text</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-3.5 py-2.5 text-xs sm:text-sm font-sans font-semibold bg-primary-container/15 border border-primary-container/35 hover:bg-primary-container/25 text-primary-container rounded-xl transition-all min-h-[40px]"
          >
            <Printer className="w-4 h-4" />
            <span>Print Paper Copy</span>
          </button>
        </div>
      </div>

      {/* Controls & Week Selector */}
      <div className="bg-surface-container-low border border-white/5 rounded-2xl p-3 sm:p-4 space-y-3 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-on-surface-variant">
            <ClipboardList className="w-4 h-4 text-primary-container shrink-0" />
            <span>Jump to a specific week or view all {resolvedWeeks.length} weeks to copy down.</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowWarmups((v) => !v)}
              className={`px-3 py-1.5 rounded-lg text-xs font-sans font-semibold border transition-all ${
                showWarmups
                  ? 'bg-primary-container/15 border-primary-container/40 text-primary-container'
                  : 'bg-surface-container-high/60 border-white/10 text-on-surface-variant hover:text-on-surface'
              }`}
            >
              {showWarmups ? 'Warm-Ups: Shown' : 'Warm-Ups: Hidden'}
            </button>

            <button
              type="button"
              onClick={() => setShowNotes((v) => !v)}
              className={`px-3 py-1.5 rounded-lg text-xs font-sans font-semibold border transition-all inline-flex items-center gap-1.5 ${
                showNotes
                  ? 'bg-primary-container/15 border-primary-container/40 text-primary-container'
                  : 'bg-surface-container-high/60 border-white/10 text-on-surface-variant hover:text-on-surface'
              }`}
            >
              <Info className="w-3.5 h-3.5" />
              {showNotes ? 'Notes: Shown' : 'Notes: Hidden'}
            </button>
          </div>
        </div>

        {/* Week Filter Row */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
          <button
            type="button"
            onClick={() => setSelectedWeekFilter('ALL')}
            className={`px-3 py-1.5 rounded-lg text-xs font-sans font-semibold whitespace-nowrap border transition-all shrink-0 ${
              selectedWeekFilter === 'ALL'
                ? 'bg-primary-container text-on-primary-container border-primary-container font-bold'
                : 'bg-surface-container-high/50 border-white/10 text-on-surface-variant hover:text-on-surface'
            }`}
          >
            All Weeks (1–{resolvedWeeks.length})
          </button>

          {resolvedWeeks.map((week) => (
            <button
              key={week.weekNumber}
              type="button"
              onClick={() => setSelectedWeekFilter(week.weekNumber)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-sans font-semibold whitespace-nowrap border transition-all shrink-0 ${
                selectedWeekFilter === week.weekNumber
                  ? 'bg-primary-container text-on-primary-container border-primary-container font-bold'
                  : 'bg-surface-container-high/50 border-white/10 text-on-surface-variant hover:text-on-surface'
              }`}
            >
              Week {week.weekNumber}
            </button>
          ))}
        </div>
      </div>

      {/* Weeks List */}
      {visibleWeeks.length === 0 ? (
        <div className="bg-surface-container-low border border-dashed border-white/10 rounded-2xl p-10 text-center">
          <FileText className="w-10 h-10 text-on-surface-variant/40 mx-auto mb-3" />
          <div className="text-sm font-semibold text-on-surface">No workout plan loaded</div>
          <p className="text-xs text-on-surface-variant mt-1">
            Select a program or add exercises in the Schedule tab to populate your full cycle sheet.
          </p>
        </div>
      ) : (
        <div className="space-y-6 print:space-y-5">
          {visibleWeeks.map((week) => {
            const isCollapsed = selectedWeekFilter === 'ALL' && Boolean(collapsedWeeks[week.weekNumber]);
            return (
              <section
                key={week.weekNumber}
                className="bg-surface-container-low border border-white/10 rounded-2xl overflow-hidden print:bg-white print:border-neutral-300 print:rounded-none print:break-inside-avoid-page"
              >
                {/* Week Header */}
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3.5 bg-surface-container-high/50 border-b border-white/10 print:bg-neutral-100 print:border-neutral-300">
                  <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-bold bg-primary-container/15 text-primary-container border border-primary-container/30 print:bg-transparent print:text-black print:border-black">
                      WEEK {week.weekNumber}
                    </span>
                    {week.dateRangeLabel && (
                      <span className="text-xs font-mono text-on-surface-variant print:text-neutral-600">
                        {week.dateRangeLabel}
                      </span>
                    )}
                    {week.matchesPreviousWeek && (
                      <span className="text-[11px] text-on-surface-variant/80 bg-white/5 px-2 py-0.5 rounded border border-white/10 print:bg-transparent print:border-neutral-300 print:text-neutral-700">
                        Same exercises &amp; targets as Week {week.weekNumber - 1}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="text-xs text-on-surface-variant print:text-neutral-700">
                      {week.totalExercises} exercises · {week.totalSets} sets
                    </span>

                    {selectedWeekFilter === 'ALL' && (
                      <button
                        type="button"
                        onClick={() => toggleWeekCollapsed(week.weekNumber)}
                        className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-on-surface-variant hover:text-on-surface transition-colors print:hidden"
                        aria-label={isCollapsed ? `Expand Week ${week.weekNumber}` : `Collapse Week ${week.weekNumber}`}
                      >
                        {isCollapsed ? (
                          <ChevronDown className="w-4 h-4" />
                        ) : (
                          <ChevronUp className="w-4 h-4" />
                        )}
                      </button>
                    )}
                  </div>
                </div>

                {/* Days Grid */}
                {!isCollapsed && (
                  <div className="p-3 sm:p-4 grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4 print:grid-cols-2 print:gap-3">
                    {week.days.map((day) => (
                      <div
                        key={`${week.weekNumber}-${day.dayKey}`}
                        className={`rounded-xl border overflow-hidden print:rounded-none print:break-inside-avoid ${
                          day.isRest
                            ? 'border-white/5 bg-background/40 lg:col-span-2 print:bg-neutral-50 print:border-neutral-300'
                            : 'border-white/10 bg-background/60 print:bg-white print:border-neutral-300'
                        }`}
                      >
                        {/* Day Title Bar */}
                        <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-white/5 bg-surface-container-high/30 print:bg-neutral-100 print:border-neutral-300">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-xs font-bold font-mono text-primary-container shrink-0 print:text-black">
                              {day.dayKey}
                            </span>
                            <span className="text-xs text-on-surface-variant/50 print:text-neutral-400">·</span>
                            <span
                              className={`text-xs sm:text-sm font-sans font-semibold truncate ${
                                day.isRest
                                  ? 'text-on-surface-variant/70 print:text-neutral-600'
                                  : 'text-on-surface print:text-black'
                              }`}
                            >
                              {day.label}
                            </span>
                          </div>
                          {!day.isRest && (
                            <span className="text-[11px] text-on-surface-variant shrink-0 ml-2 print:text-neutral-600">
                              {day.exercises.length} {day.exercises.length === 1 ? 'lift' : 'lifts'}
                            </span>
                          )}
                        </div>

                        {/* Day Body */}
                        {day.isRest ? (
                          <div className="px-3.5 py-2 text-xs text-on-surface-variant/70 italic print:text-neutral-600">
                            Rest &amp; Recovery — No lifting scheduled
                          </div>
                        ) : day.exercises.length === 0 ? (
                          <div className="px-3.5 py-3 text-xs text-on-surface-variant/60 italic">
                            No exercises scheduled (warm-ups hidden).
                          </div>
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse">
                              <thead>
                                <tr className="border-b border-white/5 text-[10px] uppercase tracking-wider text-on-surface-variant/70 print:border-neutral-300 print:text-neutral-600">
                                  <th className="py-1.5 pl-3 pr-1.5 w-6 font-medium">#</th>
                                  <th className="py-1.5 px-1.5 font-medium">Exercise</th>
                                  <th className="py-1.5 px-1.5 font-medium whitespace-nowrap text-center">
                                    Sets × Reps
                                  </th>
                                  <th className="py-1.5 pl-1.5 pr-3 font-medium whitespace-nowrap text-right">
                                    Target / RPE
                                  </th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-white/5 print:divide-neutral-200">
                                {day.exercises.map((ex, idx) => (
                                  <React.Fragment key={ex.id}>
                                    <tr className="text-xs hover:bg-white/[0.02] print:hover:bg-transparent">
                                      <td className="py-2 pl-3 pr-1.5 text-[11px] font-mono text-on-surface-variant/60 align-top print:text-neutral-500">
                                        {idx + 1}
                                      </td>
                                      <td className="py-2 px-1.5 align-top">
                                        <div className="font-sans font-medium text-on-surface leading-snug print:text-black">
                                          {ex.name}
                                        </div>
                                        {ex.target && (
                                          <div className="text-[11px] text-on-surface-variant/70 leading-tight mt-0.5 print:text-neutral-600">
                                            {ex.target}
                                          </div>
                                        )}
                                      </td>
                                      <td className="py-2 px-1.5 text-center font-mono text-on-surface whitespace-nowrap align-top print:text-black">
                                        {ex.sets || '—'} × {ex.reps || '—'}
                                      </td>
                                      <td className="py-2 pl-1.5 pr-3 text-right font-mono text-[11px] text-primary-container whitespace-nowrap align-top print:text-black">
                                        {ex.weight || '—'}
                                      </td>
                                    </tr>
                                    {showNotes && ex.notes && (
                                      <tr className="bg-white/[0.015] print:bg-neutral-50">
                                        <td />
                                        <td
                                          colSpan={3}
                                          className="pb-2 pt-0.5 px-1.5 pr-3 text-[11px] text-on-surface-variant/80 leading-relaxed print:text-neutral-700"
                                        >
                                          {ex.notes}
                                        </td>
                                      </tr>
                                    )}
                                  </React.Fragment>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </motion.div>
  );
};
