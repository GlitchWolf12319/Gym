import React, { useMemo, useState, useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { Check, TrendingDown, TrendingUp, Minus, Calendar as CalendarIcon } from 'lucide-react';
import { format, parseISO, differenceInDays, addDays } from 'date-fns';
import {
  ArchiveEntry,
  BodyMeasurementEntry,
  MeasurementUnit,
  MuscleGroupKey,
  WorkoutItem,
} from '../types';

interface MuscleDefinition {
  key: MuscleGroupKey;
  label: string;
  shortLabel: string;
  guide: string;
}

export const MUSCLE_DEFINITIONS: MuscleDefinition[] = [
  {
    key: 'chest',
    label: 'Chest',
    shortLabel: 'Chest',
    guide: 'Fullest part of the chest across the nipple line, including lats.',
  },
  {
    key: 'biceps',
    label: 'Biceps / Arms',
    shortLabel: 'Biceps',
    guide: 'Thickest part of the upper arm (biceps/triceps belly), relaxed or flexed consistently.',
  },
  {
    key: 'forearms',
    label: 'Forearms',
    shortLabel: 'Forearms',
    guide: 'Widest point of the forearm with wrist straight.',
  },
  {
    key: 'waist',
    label: 'Waist',
    shortLabel: 'Waist',
    guide: 'Narrowest point or navel level while relaxed.',
  },
  {
    key: 'hips',
    label: 'Hips / Glutes',
    shortLabel: 'Hips',
    guide: 'Widest part of the hips and glutes standing with feet together.',
  },
  {
    key: 'thighs',
    label: 'Thighs (Legs)',
    shortLabel: 'Thighs',
    guide: 'Midpoint of the thigh (~25 cm / 10 in above the kneecap).',
  },
  {
    key: 'calves',
    label: 'Calves',
    shortLabel: 'Calves',
    guide: 'Widest part of the lower leg standing relaxed (not on toes).',
  },
];

const CM_PER_INCH = 2.54;

function toDisplayValue(cmValue: number, unit: MeasurementUnit): number {
  const val = unit === 'in' ? cmValue / CM_PER_INCH : cmValue;
  return Math.round(val * 10) / 10;
}

function toCanonicalCm(displayValue: number, unit: MeasurementUnit): number {
  const cm = unit === 'in' ? displayValue * CM_PER_INCH : displayValue;
  return Math.round(cm * 100) / 100;
}

function formatMeasurement(cmValue: number | undefined, unit: MeasurementUnit): string {
  if (cmValue === undefined || isNaN(cmValue)) return '--';
  return `${toDisplayValue(cmValue, unit).toFixed(1)} ${unit}`;
}

function formatDelta(deltaCm: number, unit: MeasurementUnit): string {
  const converted = unit === 'in' ? deltaCm / CM_PER_INCH : deltaCm;
  const rounded = Math.round(converted * 10) / 10;
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded.toFixed(1)} ${unit}`;
}

interface StatsViewProps {
  measurementHistory: BodyMeasurementEntry[];
  measurementUnit: MeasurementUnit;
  onChangeUnit: (unit: MeasurementUnit) => void;
  onSaveEntry: (entry: BodyMeasurementEntry) => void;
  onDeleteEntry: (id: string) => void;
  archive: ArchiveEntry[];
  workout: WorkoutItem[];
  programStartDate: string;
  totalCycles?: number;
  cycleLength?: number;
}

type ExerciseCategory = 'Chest' | 'Back' | 'Shoulders' | 'Arms' | 'Legs' | 'Core' | 'Other';

const CATEGORY_ORDER: ExerciseCategory[] = [
  'Chest',
  'Back',
  'Shoulders',
  'Arms',
  'Legs',
  'Core',
  'Other',
];

function categorizeExercise(target?: string, name?: string): ExerciseCategory {
  const t = (target || '').toLowerCase();
  const n = (name || '').toLowerCase();

  if (/\bchest\b|\bpec\b/i.test(t)) return 'Chest';
  if (/\bback\b|\blats?\b|\btraps?\b/i.test(t)) return 'Back';
  if (/\bshoulder\b|\bdelt\b|\bneck\b/i.test(t)) return 'Shoulders';
  if (/\barm|\bbicep|\btricep|\bforearm/i.test(t)) return 'Arms';
  if (/\bleg|\bquad|\bham|\bglute|\bcalv|\bcalf|\babduct|\badduct/i.test(t)) return 'Legs';
  if (/\babs?\b|\bcore\b/i.test(t)) return 'Core';

  // Fallback on exercise name for custom/legacy logs or "Weak Point" targets
  if (/\b(chest|pec|flye|fly|incline.*press|bench press|crossover)\b/i.test(n)) return 'Chest';
  if (/\b(curl|bicep|tricep|pushdown|preacher|hammer|skull|overhead.*ext|dip)\b/i.test(n)) return 'Arms';
  if (/\b(lat|row|pull-?up|chin-?up|pulldown|pull-?around|shrug|hyperextension|prayer)\b/i.test(n)) return 'Back';
  if (/\b(shoulder|delt|lateral raise|face pull|arnold|upright row|neck)\b/i.test(n)) return 'Shoulders';
  if (/\b(squat|leg|rdl|deadlift|calf|calves|hip thrust|abduct|adduct|lunge|nordic|sissy|press)\b/i.test(n)) return 'Legs';
  if (/\b(ab|abs|crunch|plank|pallof|hanging.*raise)\b/i.test(n)) return 'Core';

  return 'Other';
}

interface CycleExerciseAggregate {
  key: string;
  name: string;
  category: ExerciseCategory;
  weightUnit: string;
  bestSetWeight: number;
  bestSetWeightKg: number;
  bestSetReps: number;
  bestE1RMKg: number;
}

interface CycleBucket {
  cycleKey: string;
  blockIndex: number;
  label: string;
  dateRange: string;
  shortDateRange: string;
  sortTime: number;
  isCurrent: boolean;
  isStarted: boolean;
  exercises: Record<string, CycleExerciseAggregate>;
}

function parseWeightParts(raw: string | number | undefined): { value: number; unit: string } {
  if (raw === undefined || raw === null) return { value: 0, unit: 'kg' };
  const str = String(raw).trim();
  if (!str) return { value: 0, unit: 'kg' };
  // Ignore RPE / descriptive intensity cues like "RPE 9-10" or "Light"
  if (/\brpe\b/i.test(str) || /^(light|moderate|heavy|bw|bodyweight)$/i.test(str)) {
    return { value: 0, unit: 'kg' };
  }
  const numMatch = str.match(/(\d+(?:\.\d+)?)/);
  if (!numMatch) return { value: 0, unit: 'kg' };
  const value = parseFloat(numMatch[1]);
  if (!isFinite(value) || value <= 0) return { value: 0, unit: 'kg' };
  const unitMatch = str.match(/\b(lbs?|kg)\b/i);
  const rawUnit = unitMatch ? unitMatch[1].toLowerCase() : 'kg';
  const unit = rawUnit.startsWith('lb') ? 'lbs' : 'kg';
  return { value, unit };
}

function parseRepsValue(raw: string | number | undefined): number {
  if (raw === undefined || raw === null) return 0;
  if (typeof raw === 'number') return isFinite(raw) && raw > 0 ? raw : 0;
  const str = String(raw).trim();
  if (!str) return 0;
  // Ignore unlogged template rep ranges like "10-12"
  if (/^\d+\s*-\s*\d+$/.test(str)) return 0;
  const numMatch = str.match(/^(\d+)$/);
  if (!numMatch) return 0;
  const parsed = parseInt(numMatch[1], 10);
  return isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function toKg(weight: number, unit: string): number {
  return unit.startsWith('lb') ? weight * 0.45359237 : weight;
}

function computeE1RMKg(weightKg: number, reps: number): number {
  if (weightKg <= 0 || reps <= 0) return 0;
  return reps === 1 ? weightKg : weightKg * (1 + reps / 30);
}

export const StatsView: React.FC<StatsViewProps> = ({
  measurementHistory,
  measurementUnit,
  onChangeUnit,
  onSaveEntry,
  onDeleteEntry,
  archive,
  workout,
  programStartDate,
  totalCycles = 10,
}) => {
  const [todayStr, setTodayStr] = useState<string>(() => format(new Date(), 'yyyy-MM-dd'));
  const [activeDate, setActiveDate] = useState<string>(() => format(new Date(), 'yyyy-MM-dd'));
  const [selectedMuscle, setSelectedMuscle] = useState<MuscleGroupKey>('biceps');
  const [hoveredMuscle, setHoveredMuscle] = useState<MuscleGroupKey | null>(null);
  const [inputValue, setInputValue] = useState<string>('');
  const [justLogged, setJustLogged] = useState<boolean>(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const isEditingInputRef = useRef<boolean>(false);
  const prevContextKeyRef = useRef<string>(`${selectedMuscle}|${activeDate}|${measurementUnit}`);
  const pendingCommitRef = useRef<{ raw: string; muscle: MuscleGroupKey; date: string } | null>(null);

  // Roll over automatically to the new day when midnight passes
  useEffect(() => {
    const checkDayRollover = () => {
      const currentDay = format(new Date(), 'yyyy-MM-dd');
      setTodayStr((prevToday) => {
        if (currentDay !== prevToday) {
          setActiveDate((prevActive) => (prevActive === prevToday ? currentDay : prevActive));
          return currentDay;
        }
        return prevToday;
      });
    };

    const interval = window.setInterval(checkDayRollover, 30000);
    document.addEventListener('visibilitychange', checkDayRollover);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', checkDayRollover);
    };
  }, []);

  // Flush any pending auto-save when switching away from Stats tab
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (pendingCommitRef.current) {
        const { raw, muscle, date } = pendingCommitRef.current;
        pendingCommitRef.current = null;
        commitValue(raw, muscle, date);
      }
    };
  }, []);

  // Sort chronological ascending for the progression graph
  const sortedAsc = useMemo(() => {
    return [...measurementHistory].sort(
      (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
    );
  }, [measurementHistory]);

  // Measurements currently shown on the guy (for activeDate)
  const activeEntry = useMemo(() => {
    return measurementHistory.find((e) => e.date === activeDate) || null;
  }, [measurementHistory, activeDate]);

  // Sync text input when changing muscle, active date, or unit (avoid clobbering active typing)
  useEffect(() => {
    const contextKey = `${selectedMuscle}|${activeDate}|${measurementUnit}`;
    const contextChanged = prevContextKeyRef.current !== contextKey;
    prevContextKeyRef.current = contextKey;

    if (!contextChanged && isEditingInputRef.current) return;

    const valCm = activeEntry?.measurements?.[selectedMuscle];
    if (typeof valCm === 'number' && !isNaN(valCm)) {
      setInputValue(toDisplayValue(valCm, measurementUnit).toFixed(1));
    } else {
      setInputValue('');
    }
  }, [selectedMuscle, activeDate, measurementUnit, activeEntry]);

  // Persist a numeric input value automatically for activeDate
  const commitValue = (rawText: string, targetMuscle: MuscleGroupKey, targetDate: string) => {
    pendingCommitRef.current = null;
    const trimmed = rawText.trim();
    const existing = measurementHistory.find((e) => e.date === targetDate);

    if (trimmed === '') {
      if (existing && existing.measurements[targetMuscle] !== undefined) {
        const nextMeasurements = { ...existing.measurements };
        delete nextMeasurements[targetMuscle];
        if (Object.keys(nextMeasurements).length === 0) {
          onDeleteEntry(existing.id);
        } else {
          onSaveEntry({
            ...existing,
            measurements: nextMeasurements,
          });
        }
      }
      return;
    }

    const parsed = parseFloat(trimmed);
    if (isNaN(parsed) || parsed <= 0) return;

    const newCm = toCanonicalCm(parsed, measurementUnit);
    if (existing && existing.measurements[targetMuscle] === newCm) return;

    const updatedEntry: BodyMeasurementEntry = {
      id: existing?.id || Math.random().toString(36).slice(2, 11),
      date: targetDate,
      measurements: {
        ...(existing?.measurements || {}),
        [targetMuscle]: newCm,
      },
    };

    onSaveEntry(updatedEntry);
    setJustLogged(true);
    window.setTimeout(() => setJustLogged(false), 1800);
  };

  const handleInputChange = (nextRaw: string) => {
    setInputValue(nextRaw);
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
    }
    const targetMuscle = selectedMuscle;
    const targetDate = activeDate;
    pendingCommitRef.current = { raw: nextRaw, muscle: targetMuscle, date: targetDate };
    saveTimerRef.current = window.setTimeout(() => {
      commitValue(nextRaw, targetMuscle, targetDate);
    }, 350);
  };

  const handleInputBlur = () => {
    isEditingInputRef.current = false;
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    commitValue(inputValue, selectedMuscle, activeDate);
  };

  const handleSelectMuscle = (key: MuscleGroupKey) => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      commitValue(inputValue, selectedMuscle, activeDate);
    }
    setSelectedMuscle(key);
    window.setTimeout(() => {
      inputRef.current?.focus();
    }, 20);
  };

  const handleSelectGraphDot = (date: string) => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      commitValue(inputValue, selectedMuscle, activeDate);
    }
    setActiveDate(date);
  };

  const activeMuscleDef =
    MUSCLE_DEFINITIONS.find((m) => m.key === selectedMuscle) || MUSCLE_DEFINITIONS[0];
  const highlightMuscle = hoveredMuscle || selectedMuscle;
  const isViewingToday = activeDate === todayStr;

  // Points for the selected muscle's progression graph
  const musclePoints = useMemo(() => {
    return sortedAsc
      .filter(
        (e) =>
          typeof e.measurements[selectedMuscle] === 'number' &&
          !isNaN(e.measurements[selectedMuscle]!)
      )
      .map((e) => ({
        id: e.id,
        date: e.date,
        valueCm: e.measurements[selectedMuscle]!,
      }));
  }, [sortedAsc, selectedMuscle]);

  // Delta calculation from first point to currently active point (or latest)
  const growthSummary = useMemo(() => {
    if (musclePoints.length < 2) return null;
    const firstCm = musclePoints[0].valueCm;
    const latestCm = musclePoints[musclePoints.length - 1].valueCm;
    const deltaCm = latestCm - firstCm;
    const pct = firstCm > 0 ? (deltaCm / firstCm) * 100 : 0;
    return { deltaCm, pct };
  }, [musclePoints]);

  // Graph SVG geometry
  const chartData = useMemo(() => {
    if (musclePoints.length === 0) return null;

    const width = 500;
    const height = 205;
    const padLeft = 48;
    const padRight = 22;
    const padTop = 26;
    const padBottom = 34;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const displayVals = musclePoints.map((p) => toDisplayValue(p.valueCm, measurementUnit));
    const minRaw = Math.min(...displayVals);
    const maxRaw = Math.max(...displayVals);
    const span = maxRaw - minRaw;
    const padY = span < 0.5 ? 1.5 : span * 0.25;
    const yMin = Math.max(0, Math.floor((minRaw - padY) * 10) / 10);
    const yMax = Math.ceil((maxRaw + padY) * 10) / 10;
    const yRange = Math.max(0.5, yMax - yMin);

    const coords = musclePoints.map((p, idx) => {
      const val = displayVals[idx];
      const x =
        musclePoints.length === 1
          ? padLeft + plotW / 2
          : padLeft + (idx / (musclePoints.length - 1)) * plotW;
      const y = padTop + plotH - ((val - yMin) / yRange) * plotH;
      return { ...p, displayVal: val, x, y };
    });

    const linePath = coords
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
      .join(' ');
    const areaPath =
      coords.length > 1
        ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
        : '';

    const yTicks = [0, 0.5, 1].map((t) => ({
      val: (yMin + t * yRange).toFixed(1),
      y: padTop + plotH - t * plotH,
    }));

    return { width, height, padLeft, padRight, padTop, plotW, plotH, coords, linePath, areaPath, yTicks };
  }, [musclePoints, measurementUnit]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      className="space-y-4 sm:space-y-6"
    >
      {/* Simple Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="font-label text-primary-container text-[11px] sm:text-xs tracking-[0.3em] sm:tracking-[0.35em]">
            Body Telemetry
          </span>
          <h2 className="font-sans font-semibold text-xl sm:text-2xl font-bold text-on-surface mt-0.5 sm:mt-1">
            Anatomical Measurement Map
          </h2>
        </div>

        <div className="flex items-center gap-2.5 sm:gap-3">
          {!isViewingToday && (
            <button
              type="button"
              onClick={() => handleSelectGraphDot(todayStr)}
              className="px-3 py-2 rounded-xl text-xs font-semibold bg-primary-container/15 text-primary-container border border-primary-container/40 hover:bg-primary-container/25 transition-colors min-h-[40px]"
            >
              Back to Today
            </button>
          )}
          <div
            className="flex items-center bg-surface-container-low border border-white/10 p-1 rounded-xl"
            role="group"
            aria-label="Measurement unit"
          >
            {(['cm', 'in'] as MeasurementUnit[]).map((u) => (
              <button
                key={u}
                type="button"
                onClick={() => onChangeUnit(u)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-mono font-bold uppercase transition-all min-h-[36px] ${
                  measurementUnit === u
                    ? 'bg-primary-container text-on-primary-container'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                {u}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Anatomical Measurement Map */}
      <div className="bg-surface-container-low border border-white/5 p-3.5 sm:p-4 md:p-6 space-y-4 sm:space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
          <span className="font-mono text-primary-container font-semibold">
            {isViewingToday
              ? `Today · ${format(parseISO(activeDate), 'MMM d, yyyy')}`
              : `Viewing · ${format(parseISO(activeDate), 'MMM d, yyyy')}`}
          </span>
          <span className="text-on-surface-variant">
            Tap a muscle to enter its size
          </span>
        </div>

        <div className="relative bg-background/60 border border-primary-container/15 rounded-2xl p-1.5 sm:p-3 md:p-4 max-w-3xl mx-auto overflow-hidden">
          <svg
            viewBox="10 18 620 444"
            className="w-full h-auto select-none"
            role="img"
            aria-label="Interactive anatomical measurement map"
          >
            <defs>
              <radialGradient id="bodyScannerGlow" cx="50%" cy="42%" r="48%">
                <stop offset="0%" stopColor="rgba(0, 229, 255, 0.14)" />
                <stop offset="100%" stopColor="rgba(0, 229, 255, 0)" />
              </radialGradient>
              <filter id="cyanGlow" x="-30%" y="-30%" width="160%" height="160%">
                <feGaussianBlur stdDeviation="3" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            <rect x="0" y="0" width="640" height="480" fill="url(#bodyScannerGlow)" />
            <line
              x1="320"
              y1="16"
              x2="320"
              y2="466"
              stroke="rgba(0, 229, 255, 0.08)"
              strokeDasharray="4 6"
            />

            {/* Human Outline */}
            <g
              fill="rgba(0, 229, 255, 0.04)"
              stroke="rgba(224, 247, 250, 0.45)"
              strokeWidth="1.75"
              strokeLinejoin="round"
              strokeLinecap="round"
            >
              <ellipse cx="320" cy="48" rx="18" ry="22" />
              <path
                d="
                  M 309 68
                  L 307 84
                  L 262 94
                  C 250 97, 242 108, 236 126
                  L 224 168
                  L 206 218
                  L 196 248
                  C 194 256, 204 260, 210 250
                  L 222 224
                  L 242 178
                  L 256 144
                  L 262 152
                  L 272 192
                  C 264 212, 260 228, 262 248
                  L 255 292
                  L 264 344
                  C 257 368, 255 388, 265 412
                  L 272 440
                  L 262 454
                  L 292 454
                  L 292 436
                  L 296 392
                  C 300 374, 298 358, 294 342
                  L 304 288
                  L 315 248
                  L 325 248
                  L 336 288
                  L 346 342
                  C 342 358, 340 374, 344 392
                  L 348 436
                  L 348 454
                  L 378 454
                  L 368 440
                  L 375 412
                  C 385 388, 383 368, 376 344
                  L 385 292
                  L 378 248
                  C 380 228, 376 212, 368 192
                  L 378 152
                  L 384 144
                  L 398 178
                  L 418 224
                  L 430 250
                  C 436 260, 446 256, 444 248
                  L 434 218
                  L 416 168
                  L 404 126
                  C 398 108, 390 97, 378 94
                  L 333 84
                  L 331 68
                  Z
                "
              />
            </g>

            {/* Anatomical Contour Lines */}
            <g
              fill="none"
              stroke="rgba(0, 229, 255, 0.2)"
              strokeWidth="1.1"
              strokeLinecap="round"
            >
              <path d="M 276 96 Q 302 103 320 99 Q 338 103 364 96" />
              <path d="M 268 126 Q 294 136 318 128" />
              <path d="M 372 126 Q 346 136 322 128" />
              <path d="M 298 144 Q 300 176 296 206" />
              <path d="M 342 144 Q 340 176 344 206" />
              <line x1="302" y1="162" x2="338" y2="162" />
              <line x1="302" y1="184" x2="338" y2="184" />
              <path d="M 275 216 Q 295 232 320 242 Q 345 232 365 216" />
              <path d="M 270 264 Q 278 296 276 330" />
              <path d="M 370 264 Q 362 296 364 330" />
              <path d="M 270 362 Q 282 378 278 398" />
              <path d="M 370 362 Q 358 378 362 398" />
            </g>

            {/* Interactive Muscle Hit Zones */}
            <g
              className="cursor-pointer"
              onClick={() => handleSelectMuscle('chest')}
              onMouseEnter={() => setHoveredMuscle('chest')}
              onMouseLeave={() => setHoveredMuscle(null)}
            >
              <rect
                x="262"
                y="104"
                width="116"
                height="34"
                rx="10"
                fill={highlightMuscle === 'chest' ? 'rgba(0, 229, 255, 0.26)' : 'rgba(0, 229, 255, 0.05)'}
                stroke={highlightMuscle === 'chest' ? '#00e5ff' : 'transparent'}
                strokeWidth="1.5"
              />
              {highlightMuscle === 'chest' && (
                <line x1="262" y1="121" x2="378" y2="121" stroke="#00e5ff" strokeWidth="2" strokeDasharray="4 3" filter="url(#cyanGlow)" />
              )}
            </g>

            <g
              className="cursor-pointer"
              onClick={() => handleSelectMuscle('biceps')}
              onMouseEnter={() => setHoveredMuscle('biceps')}
              onMouseLeave={() => setHoveredMuscle(null)}
            >
              <ellipse
                cx="396"
                cy="138"
                rx="13"
                ry="22"
                transform="rotate(-16 396 138)"
                fill={highlightMuscle === 'biceps' ? 'rgba(0, 229, 255, 0.28)' : 'rgba(0, 229, 255, 0.05)'}
                stroke={highlightMuscle === 'biceps' ? '#00e5ff' : 'transparent'}
                strokeWidth="1.5"
              />
              <ellipse
                cx="244"
                cy="138"
                rx="13"
                ry="22"
                transform="rotate(16 244 138)"
                fill={highlightMuscle === 'biceps' ? 'rgba(0, 229, 255, 0.18)' : 'transparent'}
              />
              {highlightMuscle === 'biceps' && (
                <line x1="383" y1="142" x2="409" y2="134" stroke="#00e5ff" strokeWidth="2" strokeDasharray="3 2" filter="url(#cyanGlow)" />
              )}
            </g>

            <g
              className="cursor-pointer"
              onClick={() => handleSelectMuscle('forearms')}
              onMouseEnter={() => setHoveredMuscle('forearms')}
              onMouseLeave={() => setHoveredMuscle(null)}
            >
              <ellipse
                cx="417"
                cy="196"
                rx="10"
                ry="22"
                transform="rotate(-22 417 196)"
                fill={highlightMuscle === 'forearms' ? 'rgba(0, 229, 255, 0.28)' : 'rgba(0, 229, 255, 0.05)'}
                stroke={highlightMuscle === 'forearms' ? '#00e5ff' : 'transparent'}
                strokeWidth="1.5"
              />
              <ellipse
                cx="223"
                cy="196"
                rx="10"
                ry="22"
                transform="rotate(22 223 196)"
                fill={highlightMuscle === 'forearms' ? 'rgba(0, 229, 255, 0.18)' : 'transparent'}
              />
              {highlightMuscle === 'forearms' && (
                <line x1="406" y1="201" x2="428" y2="191" stroke="#00e5ff" strokeWidth="2" strokeDasharray="3 2" filter="url(#cyanGlow)" />
              )}
            </g>

            <g
              className="cursor-pointer"
              onClick={() => handleSelectMuscle('waist')}
              onMouseEnter={() => setHoveredMuscle('waist')}
              onMouseLeave={() => setHoveredMuscle(null)}
            >
              <rect
                x="272"
                y="175"
                width="96"
                height="28"
                rx="8"
                fill={highlightMuscle === 'waist' ? 'rgba(0, 229, 255, 0.26)' : 'rgba(0, 229, 255, 0.05)'}
                stroke={highlightMuscle === 'waist' ? '#00e5ff' : 'transparent'}
                strokeWidth="1.5"
              />
              {highlightMuscle === 'waist' && (
                <line x1="272" y1="190" x2="368" y2="190" stroke="#00e5ff" strokeWidth="2" strokeDasharray="4 3" filter="url(#cyanGlow)" />
              )}
            </g>

            <g
              className="cursor-pointer"
              onClick={() => handleSelectMuscle('hips')}
              onMouseEnter={() => setHoveredMuscle('hips')}
              onMouseLeave={() => setHoveredMuscle(null)}
            >
              <rect
                x="262"
                y="214"
                width="116"
                height="32"
                rx="10"
                fill={highlightMuscle === 'hips' ? 'rgba(0, 229, 255, 0.26)' : 'rgba(0, 229, 255, 0.05)'}
                stroke={highlightMuscle === 'hips' ? '#00e5ff' : 'transparent'}
                strokeWidth="1.5"
              />
              {highlightMuscle === 'hips' && (
                <line x1="262" y1="231" x2="378" y2="231" stroke="#00e5ff" strokeWidth="2" strokeDasharray="4 3" filter="url(#cyanGlow)" />
              )}
            </g>

            <g
              className="cursor-pointer"
              onClick={() => handleSelectMuscle('thighs')}
              onMouseEnter={() => setHoveredMuscle('thighs')}
              onMouseLeave={() => setHoveredMuscle(null)}
            >
              <ellipse
                cx="281"
                cy="288"
                rx="21"
                ry="36"
                fill={highlightMuscle === 'thighs' ? 'rgba(0, 229, 255, 0.28)' : 'rgba(0, 229, 255, 0.05)'}
                stroke={highlightMuscle === 'thighs' ? '#00e5ff' : 'transparent'}
                strokeWidth="1.5"
              />
              <ellipse
                cx="359"
                cy="288"
                rx="21"
                ry="36"
                fill={highlightMuscle === 'thighs' ? 'rgba(0, 229, 255, 0.18)' : 'transparent'}
              />
              {highlightMuscle === 'thighs' && (
                <line x1="258" y1="286" x2="303" y2="286" stroke="#00e5ff" strokeWidth="2" strokeDasharray="3 2" filter="url(#cyanGlow)" />
              )}
            </g>

            <g
              className="cursor-pointer"
              onClick={() => handleSelectMuscle('calves')}
              onMouseEnter={() => setHoveredMuscle('calves')}
              onMouseLeave={() => setHoveredMuscle(null)}
            >
              <ellipse
                cx="363"
                cy="380"
                rx="16"
                ry="28"
                fill={highlightMuscle === 'calves' ? 'rgba(0, 229, 255, 0.28)' : 'rgba(0, 229, 255, 0.05)'}
                stroke={highlightMuscle === 'calves' ? '#00e5ff' : 'transparent'}
                strokeWidth="1.5"
              />
              <ellipse
                cx="277"
                cy="380"
                rx="16"
                ry="28"
                fill={highlightMuscle === 'calves' ? 'rgba(0, 229, 255, 0.18)' : 'transparent'}
              />
              {highlightMuscle === 'calves' && (
                <line x1="346" y1="380" x2="380" y2="380" stroke="#00e5ff" strokeWidth="2" strokeDasharray="3 2" filter="url(#cyanGlow)" />
              )}
            </g>

            {/* Leader Lines & Callout Labels */}
            {[
              {
                key: 'chest' as MuscleGroupKey,
                title: 'CHEST',
                anchor: [292, 121],
                elbow: [198, 108],
                end: [164, 108],
                box: { x: 14, y: 83, w: 150, h: 50 },
              },
              {
                key: 'waist' as MuscleGroupKey,
                title: 'WAIST',
                anchor: [280, 190],
                elbow: [198, 190],
                end: [164, 190],
                box: { x: 14, y: 165, w: 150, h: 50 },
              },
              {
                key: 'thighs' as MuscleGroupKey,
                title: 'THIGHS',
                anchor: [280, 286],
                elbow: [198, 286],
                end: [164, 286],
                box: { x: 14, y: 261, w: 150, h: 50 },
              },
              {
                key: 'biceps' as MuscleGroupKey,
                title: 'BICEPS',
                anchor: [396, 138],
                elbow: [446, 108],
                end: [476, 108],
                box: { x: 476, y: 83, w: 150, h: 50 },
              },
              {
                key: 'forearms' as MuscleGroupKey,
                title: 'FOREARMS',
                anchor: [418, 196],
                elbow: [448, 184],
                end: [476, 184],
                box: { x: 476, y: 159, w: 150, h: 50 },
              },
              {
                key: 'hips' as MuscleGroupKey,
                title: 'HIPS / GLUTES',
                anchor: [368, 231],
                elbow: [446, 258],
                end: [476, 258],
                box: { x: 476, y: 233, w: 150, h: 50 },
              },
              {
                key: 'calves' as MuscleGroupKey,
                title: 'CALVES',
                anchor: [364, 380],
                elbow: [446, 380],
                end: [476, 380],
                box: { x: 476, y: 355, w: 150, h: 50 },
              },
            ].map((item) => {
              const isActive = highlightMuscle === item.key;
              const valueForDateCm = activeEntry?.measurements?.[item.key];
              const valueStr = formatMeasurement(valueForDateCm, measurementUnit);

              return (
                <g
                  key={item.key}
                  className="cursor-pointer"
                  onClick={() => handleSelectMuscle(item.key)}
                  onMouseEnter={() => setHoveredMuscle(item.key)}
                  onMouseLeave={() => setHoveredMuscle(null)}
                >
                  <polyline
                    points={`${item.anchor[0]},${item.anchor[1]} ${item.elbow[0]},${item.elbow[1]} ${item.end[0]},${item.end[1]}`}
                    fill="none"
                    stroke={isActive ? '#00e5ff' : 'rgba(0, 229, 255, 0.35)'}
                    strokeWidth={isActive ? '2.2' : '1.25'}
                    filter={isActive ? 'url(#cyanGlow)' : undefined}
                  />
                  <circle
                    cx={item.anchor[0]}
                    cy={item.anchor[1]}
                    r={isActive ? 5 : 3.5}
                    fill={isActive ? '#00e5ff' : '#121212'}
                    stroke="#00e5ff"
                    strokeWidth={isActive ? 2 : 1.5}
                  />
                  <rect
                    x={item.box.x}
                    y={item.box.y}
                    width={item.box.w}
                    height={item.box.h}
                    rx="8"
                    fill={isActive ? 'rgba(0, 229, 255, 0.14)' : 'rgba(24, 24, 27, 0.92)'}
                    stroke={isActive ? '#00e5ff' : 'rgba(255, 255, 255, 0.12)'}
                    strokeWidth={isActive ? '1.75' : '1'}
                  />
                  <text
                    x={item.box.x + 10}
                    y={item.box.y + 19}
                    fill={isActive ? '#00e5ff' : '#e4e4e7'}
                    fontSize="11.5"
                    fontWeight="700"
                    letterSpacing="0.06em"
                  >
                    {item.title}
                  </text>
                  <text
                    x={item.box.x + 10}
                    y={item.box.y + 40}
                    fill={valueForDateCm !== undefined ? '#ffffff' : 'rgba(255,255,255,0.45)'}
                    fontSize="15.5"
                    fontWeight="700"
                    fontFamily="monospace"
                  >
                    {valueStr}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Thumb-friendly Mobile Muscle Quick Selector */}
        <div className="grid grid-cols-2 gap-2 sm:hidden">
          {MUSCLE_DEFINITIONS.map((m, idx) => {
            const isSelected = selectedMuscle === m.key;
            const valCm = activeEntry?.measurements?.[m.key];
            return (
              <button
                key={m.key}
                type="button"
                onClick={() => handleSelectMuscle(m.key)}
                className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-left transition-colors min-h-[44px] ${
                  idx === MUSCLE_DEFINITIONS.length - 1 ? 'col-span-2' : ''
                } ${
                  isSelected
                    ? 'bg-primary-container/15 border-primary-container text-on-surface'
                    : 'bg-background/50 border-white/10 text-on-surface-variant'
                }`}
              >
                <span className={`text-xs font-semibold truncate ${isSelected ? 'text-primary-container' : ''}`}>
                  {m.shortLabel}
                </span>
                <span className="text-xs font-mono font-bold text-on-surface shrink-0">
                  {formatMeasurement(valCm, measurementUnit)}
                </span>
              </button>
            );
          })}
        </div>

        {/* Inline Auto-Logging Input for the Selected Muscle */}
        <div className="max-w-3xl mx-auto bg-surface-container-high/70 border border-primary-container/25 rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
          <div className="min-w-0">
            <div className="text-sm font-bold text-primary-container">
              {activeMuscleDef.label} · {format(parseISO(activeDate), 'MMM d, yyyy')}
            </div>
            <p className="text-xs text-on-surface-variant mt-0.5 leading-relaxed">
              {activeMuscleDef.guide}
            </p>
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
            <div className="flex items-center bg-background/80 border border-primary-container/40 rounded-xl px-3 py-1.5 focus-within:border-primary-container">
              <input
                ref={inputRef}
                type="number"
                step="0.1"
                min="1"
                max="300"
                inputMode="decimal"
                value={inputValue}
                onFocus={() => {
                  isEditingInputRef.current = true;
                }}
                onChange={(e) => handleInputChange(e.target.value)}
                onBlur={handleInputBlur}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur();
                  }
                }}
                placeholder="0.0"
                aria-label={`${activeMuscleDef.label} size in ${measurementUnit}`}
                className="w-24 bg-transparent text-base sm:text-lg font-mono tabular-nums font-bold text-on-surface outline-none"
              />
              <span className="text-xs font-mono text-on-surface-variant ml-1">
                {measurementUnit}
              </span>
            </div>

            {justLogged && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400">
                <Check className="w-4 h-4" />
                Saved
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Progression Graph */}
      <div className="bg-surface-container-low border border-white/5 p-3.5 sm:p-4 md:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-sans font-semibold text-base md:text-lg font-bold text-on-surface">
              {activeMuscleDef.label} Progression
            </h3>
            <p className="text-xs text-on-surface-variant">
              Click any dot on the graph to view all measurements from that day
            </p>
          </div>

          <div className="font-mono tabular-nums text-sm font-bold flex items-center gap-1.5">
            {growthSummary ? (
              growthSummary.deltaCm > 0.05 ? (
                <span className="text-emerald-400 flex items-center gap-1">
                  <TrendingUp className="w-4 h-4" />
                  {formatDelta(growthSummary.deltaCm, measurementUnit)} ({growthSummary.pct > 0 ? '+' : ''}
                  {growthSummary.pct.toFixed(1)}%)
                </span>
              ) : growthSummary.deltaCm < -0.05 ? (
                <span className="text-amber-400 flex items-center gap-1">
                  <TrendingDown className="w-4 h-4" />
                  {formatDelta(growthSummary.deltaCm, measurementUnit)} ({growthSummary.pct.toFixed(1)}%)
                </span>
              ) : (
                <span className="text-primary-container flex items-center gap-1">
                  <Minus className="w-4 h-4" />
                  0.0 {measurementUnit}
                </span>
              )
            ) : (
              <span className="text-xs text-on-surface-variant font-normal">
                {musclePoints.length === 1 ? 'Baseline set' : 'No data yet'}
              </span>
            )}
          </div>
        </div>

        <div className="bg-background/60 border border-white/5 rounded-2xl p-3 md:p-4">
          {chartData ? (
            <svg
              viewBox={`0 0 ${chartData.width} ${chartData.height}`}
              className="w-full h-auto overflow-visible"
              role="img"
              aria-label={`${activeMuscleDef.label} growth graph`}
            >
              <defs>
                <linearGradient id="muscleAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#00e5ff" stopOpacity="0.30" />
                  <stop offset="100%" stopColor="#00e5ff" stopOpacity="0.01" />
                </linearGradient>
              </defs>

              {chartData.yTicks.map((tick, idx) => (
                <g key={idx}>
                  <line
                    x1={chartData.padLeft}
                    y1={tick.y}
                    x2={chartData.width - chartData.padRight}
                    y2={tick.y}
                    stroke="rgba(255, 255, 255, 0.07)"
                  />
                  <text
                    x={chartData.padLeft - 8}
                    y={tick.y + 4}
                    textAnchor="end"
                    fill="rgba(255, 255, 255, 0.5)"
                    fontSize="11.5"
                    fontFamily="monospace"
                  >
                    {tick.val}
                  </text>
                </g>
              ))}

              {chartData.areaPath && (
                <path d={chartData.areaPath} fill="url(#muscleAreaGrad)" />
              )}

              {chartData.coords.length > 1 && (
                <path
                  d={chartData.linePath}
                  fill="none"
                  stroke="#00e5ff"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}

              {chartData.coords.map((pt, idx) => {
                const isSelectedDate = pt.date === activeDate;
                const showXLabel =
                  chartData.coords.length <= 6 ||
                  idx === 0 ||
                  idx === chartData.coords.length - 1 ||
                  isSelectedDate;

                return (
                  <g
                    key={pt.id}
                    className="cursor-pointer"
                    onClick={() => handleSelectGraphDot(pt.date)}
                  >
                    <circle cx={pt.x} cy={pt.y} r={20} fill="transparent" />
                    {isSelectedDate && (
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={10}
                        fill="rgba(0, 229, 255, 0.25)"
                      />
                    )}
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={isSelectedDate ? 5.5 : 4}
                      fill={isSelectedDate ? '#00e5ff' : '#121212'}
                      stroke="#00e5ff"
                      strokeWidth="2"
                    />
                    {isSelectedDate && (
                      <text
                        x={pt.x}
                        y={pt.y - 12}
                        textAnchor="middle"
                        fill="#00e5ff"
                        fontSize="12"
                        fontWeight="700"
                        fontFamily="monospace"
                      >
                        {pt.displayVal.toFixed(1)} {measurementUnit}
                      </text>
                    )}
                    {showXLabel && (
                      <text
                        x={pt.x}
                        y={chartData.height - 9}
                        textAnchor="middle"
                        fill={isSelectedDate ? '#00e5ff' : 'rgba(255, 255, 255, 0.55)'}
                        fontSize="11.5"
                        fontFamily="monospace"
                      >
                        {format(parseISO(pt.date), 'MMM d')}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          ) : (
            <div className="h-[170px] flex flex-col items-center justify-center text-center px-4">
              <div className="text-sm font-semibold text-on-surface">
                No {activeMuscleDef.label} logs yet
              </div>
              <p className="text-xs text-on-surface-variant mt-1">
                Click {activeMuscleDef.shortLabel} on the map above and enter a size to start your graph.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* 10-Day Cycle Progressive Overload Comparison Box */}
      {(() => {
        const CYCLE_DAYS = 10;

        // Anchor Cycle 1 strictly to programStartDate (falls back to todayStr)
        let anchorDate: Date = parseISO(todayStr);
        try {
          if (programStartDate) {
            const parsedStart = parseISO(programStartDate);
            if (!isNaN(parsedStart.getTime())) anchorDate = parsedStart;
          }
        } catch {
          anchorDate = parseISO(todayStr);
        }

        const todayDate = parseISO(todayStr);
        const diffToToday = differenceInDays(todayDate, anchorDate);
        const isProgramStarted = diffToToday >= 0;
        const todayBlockIndex = isProgramStarted ? Math.floor(diffToToday / CYCLE_DAYS) : -1;
        const cycleCount = Math.max(totalCycles || 10, todayBlockIndex + 1);

        // Combine archived workouts with today's live workout
        const sessionsByDate = new Map<string, WorkoutItem[]>();
        for (const entry of archive) {
          if (entry.exercises && entry.exercises.length > 0) {
            sessionsByDate.set(entry.date, entry.exercises);
          }
        }
        if (workout.length > 0) {
          const todayCompleted = workout.filter((ex) => ex.completed);
          sessionsByDate.set(todayStr, todayCompleted);
        }

        const bucketsMap = new Map<number, CycleBucket>();

        const ensureBucket = (blockIdx: number): CycleBucket => {
          if (!bucketsMap.has(blockIdx)) {
            const startD = addDays(anchorDate, blockIdx * CYCLE_DAYS);
            const endD = addDays(startD, CYCLE_DAYS - 1);
            bucketsMap.set(blockIdx, {
              cycleKey: `C-${blockIdx}`,
              blockIndex: blockIdx,
              label: `Cycle ${blockIdx + 1}`,
              dateRange: `${format(startD, 'MMM d')}–${format(endD, 'MMM d')}`,
              shortDateRange: `${format(startD, 'M/d')}–${format(endD, 'M/d')}`,
              sortTime: startD.getTime(),
              isCurrent: isProgramStarted && blockIdx === todayBlockIndex,
              isStarted: isProgramStarted && blockIdx <= todayBlockIndex,
              exercises: {},
            });
          }
          return bucketsMap.get(blockIdx)!;
        };

        // Pre-populate every cycle (Cycle 1..cycleCount), even cycles not started/done yet
        for (let i = 0; i < cycleCount; i++) {
          ensureBucket(i);
        }

        if (isProgramStarted) {
          sessionsByDate.forEach((exercises, dateStr) => {
            let entryDate: Date;
            try {
              entryDate = parseISO(dateStr);
              if (isNaN(entryDate.getTime())) return;
            } catch {
              return;
            }

            const diffDays = differenceInDays(entryDate, anchorDate);
            // Ignore workouts before the active program/workout start date and any future cycles
            if (diffDays < 0) return;
            const blockIndex = Math.floor(diffDays / CYCLE_DAYS);
            if (blockIndex > todayBlockIndex) return;

            const bucket = ensureBucket(blockIndex);

            for (const ex of exercises) {
              if (!ex.name) continue;
              // Only track exercises that were actually saved/completed
              if (!ex.completed) continue;
              if (/warm-?up/i.test(ex.name)) continue;

              const hasSetData = Boolean(ex.setData && ex.setData.length > 0);
              const setsList = hasSetData
                ? ex.setData!
                : [{ weight: ex.weight, reps: ex.reps }];

              const exDefaultWeight = parseWeightParts(ex.weight);
              const exDefaultReps = parseRepsValue(ex.reps);

              let bestW = 0;
              let bestWKg = 0;
              let bestR = 0;
              let bestUnit = 'kg';
              let bestE1RM = 0;
              let foundValidSet = false;

              for (const s of setsList) {
                const setWeight = parseWeightParts(s.weight);
                const useSetWeight =
                  setWeight.value > 0
                    ? setWeight
                    : exDefaultWeight.value > 0
                      ? exDefaultWeight
                      : { value: 0, unit: 'kg' };

                let r = parseRepsValue(s.reps);
                if (r <= 0) r = exDefaultReps;

                if (r <= 0) continue;

                const wKg = toKg(useSetWeight.value, useSetWeight.unit);
                const e1rm = computeE1RMKg(wKg, r);
                foundValidSet = true;

                const isBetter =
                  useSetWeight.value > 0
                    ? e1rm > bestE1RM + 0.001 ||
                      (Math.abs(e1rm - bestE1RM) <= 0.001 &&
                        (wKg > bestWKg || (wKg === bestWKg && r > bestR)))
                    : bestW === 0 && r > bestR;

                if (isBetter) {
                  bestW = useSetWeight.value;
                  bestWKg = wKg;
                  bestR = r;
                  bestUnit = useSetWeight.unit;
                  bestE1RM = e1rm;
                }
              }

              if (!foundValidSet) continue;

              const exKey = ex.name.trim().toUpperCase();
              const prevAgg = bucket.exercises[exKey];
              const category = categorizeExercise(ex.target, ex.name);

              if (!prevAgg) {
                bucket.exercises[exKey] = {
                  key: exKey,
                  name: ex.name,
                  category,
                  weightUnit: bestUnit,
                  bestSetWeight: bestW,
                  bestSetWeightKg: bestWKg,
                  bestSetReps: bestR,
                  bestE1RMKg: bestE1RM,
                };
              } else {
                const isBetterThanPrev =
                  bestW > 0
                    ? bestE1RM > prevAgg.bestE1RMKg + 0.001 ||
                      (Math.abs(bestE1RM - prevAgg.bestE1RMKg) <= 0.001 &&
                        (bestWKg > prevAgg.bestSetWeightKg ||
                          (bestWKg === prevAgg.bestSetWeightKg &&
                            bestR > prevAgg.bestSetReps)))
                    : prevAgg.bestSetWeight === 0 && bestR > prevAgg.bestSetReps;

                if (isBetterThanPrev) {
                  prevAgg.weightUnit = bestUnit;
                  prevAgg.bestSetWeight = bestW;
                  prevAgg.bestSetWeightKg = bestWKg;
                  prevAgg.bestSetReps = bestR;
                  prevAgg.bestE1RMKg = bestE1RM;
                }
              }
            }
          });
        }

        const cycles = Array.from(bucketsMap.values()).sort(
          (a, b) => a.blockIndex - b.blockIndex
        );

        return (
          <CycleOverloadBox
            cycles={cycles}
            pendingStartLabel={!isProgramStarted ? format(anchorDate, 'MMM d, yyyy') : undefined}
          />
        );
      })()}
    </motion.div>
  );
};

type CellStatus = 'improving' | 'backwards' | 'same' | 'first';

function compareCycleLifts(
  prev: CycleExerciseAggregate | undefined,
  curr: CycleExerciseAggregate
): { status: CellStatus; pct: number } {
  if (!prev) {
    return { status: 'first', pct: 0 };
  }

  let pct = 0;
  let status: 'improving' | 'backwards' | 'same' = 'same';

  if (prev.bestSetWeight > 0 && curr.bestSetWeight > 0) {
    if (
      Math.abs(prev.bestSetWeightKg - curr.bestSetWeightKg) < 0.001 &&
      prev.bestSetReps === curr.bestSetReps
    ) {
      pct = 0;
      status = 'same';
    } else if (prev.bestE1RMKg > 0) {
      pct = ((curr.bestE1RMKg - prev.bestE1RMKg) / prev.bestE1RMKg) * 100;
      if (pct > 0.05) status = 'improving';
      else if (pct < -0.05) status = 'backwards';
    }
  } else if (prev.bestSetWeight === 0 && curr.bestSetWeight > 0) {
    status = 'improving';
    pct = 0;
  } else if (prev.bestSetWeight > 0 && curr.bestSetWeight === 0) {
    status = 'backwards';
    pct = 0;
  } else {
    if (prev.bestSetReps > 0) {
      pct = ((curr.bestSetReps - prev.bestSetReps) / prev.bestSetReps) * 100;
    }
    if (curr.bestSetReps > prev.bestSetReps) status = 'improving';
    else if (curr.bestSetReps < prev.bestSetReps) status = 'backwards';
  }

  return { status, pct };
}

interface CycleGridCell {
  agg?: CycleExerciseAggregate;
  status: CellStatus | 'not_done' | 'upcoming';
  pct: number;
}

interface CycleGridRow {
  key: string;
  name: string;
  category: ExerciseCategory;
  cells: CycleGridCell[];
  latestStatus: CellStatus;
  lastCycleIndex: number;
}

const CycleOverloadBox: React.FC<{
  cycles: CycleBucket[];
  pendingStartLabel?: string;
}> = ({ cycles, pendingStartLabel }) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [selectedCategory, setSelectedCategory] = useState<'All' | ExerciseCategory>('All');

  const gridRows = useMemo<CycleGridRow[]>(() => {
    if (cycles.length === 0) return [];

    // Gather only exercises that were saved/completed in at least one started cycle
    const metaByKey = new Map<string, { name: string; category: ExerciseCategory }>();
    for (const cycle of cycles) {
      const keys = Object.keys(cycle.exercises);
      for (const k of keys) {
        const agg = cycle.exercises[k];
        const existing = metaByKey.get(k);
        if (!existing) {
          metaByKey.set(k, { name: agg.name, category: agg.category });
        } else if (existing.category === 'Other' && agg.category !== 'Other') {
          metaByKey.set(k, { name: existing.name, category: agg.category });
        }
      }
    }

    const rows: CycleGridRow[] = [];

    metaByKey.forEach((meta, key) => {
      let lastAgg: CycleExerciseAggregate | undefined;
      let latestStatus: CellStatus = 'first';
      let lastCycleIndex = -1;

      const cells: CycleGridCell[] = cycles.map((cycle, idx) => {
        if (!cycle.isStarted) {
          return { status: 'upcoming', pct: 0 };
        }
        const curr = cycle.exercises[key];
        if (!curr) {
          return { status: 'not_done', pct: 0 };
        }
        const { status, pct } = compareCycleLifts(lastAgg, curr);
        lastAgg = curr;
        latestStatus = status;
        lastCycleIndex = idx;
        return { agg: curr, status, pct };
      });

      rows.push({
        key,
        name: meta.name,
        category: meta.category,
        cells,
        latestStatus,
        lastCycleIndex,
      });
    });

    const rank = (s: CellStatus) =>
      s === 'improving' ? 0 : s === 'backwards' ? 1 : s === 'same' ? 2 : 3;

    rows.sort((a, b) => {
      const catDiff =
        CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category);
      if (catDiff !== 0) return catDiff;
      if (b.lastCycleIndex !== a.lastCycleIndex) {
        return b.lastCycleIndex - a.lastCycleIndex;
      }
      const rDiff = rank(a.latestStatus) - rank(b.latestStatus);
      if (rDiff !== 0) return rDiff;
      return a.name.localeCompare(b.name);
    });

    return rows;
  }, [cycles]);

  const availableCategories = useMemo<ExerciseCategory[]>(() => {
    const present = new Set<ExerciseCategory>();
    for (const r of gridRows) present.add(r.category);
    return CATEGORY_ORDER.filter((c) => present.has(c));
  }, [gridRows]);

  const activeCategory =
    selectedCategory !== 'All' && !availableCategories.includes(selectedCategory)
      ? 'All'
      : selectedCategory;

  const groupedSections = useMemo(() => {
    const cats =
      activeCategory === 'All' ? availableCategories : [activeCategory];
    return cats
      .map((cat) => ({
        category: cat,
        rows: gridRows.filter((r) => r.category === cat),
      }))
      .filter((s) => s.rows.length > 0);
  }, [activeCategory, availableCategories, gridRows]);

  const currentIdx = cycles.findIndex((c) => c.isCurrent);
  useEffect(() => {
    const el = scrollRef.current;
    if (el && currentIdx >= 4) {
      const colStep = window.innerWidth < 640 ? 70 : 84;
      el.scrollLeft = Math.max(0, (currentIdx - 3) * colStep);
    }
  }, [currentIdx]);

  const startedCount = cycles.filter((c) => c.isStarted).length;
  const visibleRows = useMemo(
    () => groupedSections.flatMap((s) => s.rows),
    [groupedSections]
  );
  const improvedCount = visibleRows.filter((r) => r.latestStatus === 'improving').length;
  const downCount = visibleRows.filter((r) => r.latestStatus === 'backwards').length;

  const formatBest = (agg?: CycleExerciseAggregate) => {
    if (!agg) return 'Not Done';
    if (agg.bestSetWeight > 0) {
      return `${agg.bestSetWeight} ${agg.weightUnit} × ${agg.bestSetReps}`;
    }
    return `${agg.bestSetReps} reps`;
  };

  return (
    <div className="bg-surface-container-low border border-white/5 p-2 sm:p-4 md:p-5 space-y-2.5 sm:space-y-3">
      <div className="flex flex-wrap items-start sm:items-center justify-between gap-2 px-0.5 sm:px-0">
        <div className="min-w-0">
          <h3 className="font-sans font-semibold text-xs sm:text-base md:text-lg font-bold text-primary-container flex items-center gap-1.5 sm:gap-2">
            <CalendarIcon className="w-3.5 h-3.5 sm:w-4 sm:h-4 md:w-5 md:h-5 shrink-0" />
            <span>10-Day Cycle Progress</span>
          </h3>
          <p className="text-[10px] sm:text-[11px] font-mono text-on-surface-variant mt-0.5">
            {pendingStartLabel
              ? `Cycle 1 starts on ${pendingStartLabel} · ${cycles.length} cycles`
              : `${startedCount} of ${cycles.length} cycles started · Grouped by muscle`}
          </p>
        </div>

        {startedCount >= 2 && visibleRows.length > 0 && (
          <div className="flex items-center gap-2 sm:gap-3 text-[10px] sm:text-xs font-mono font-semibold shrink-0">
            {improvedCount > 0 ? (
              <span className="text-emerald-400 flex items-center gap-1">
                <TrendingUp className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                {improvedCount} up
              </span>
            ) : (
              <span className="text-on-surface-variant flex items-center gap-1">
                <Minus className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-primary-container" />
                No gains yet
              </span>
            )}
            {downCount > 0 && (
              <span className="text-error flex items-center gap-1">
                <TrendingDown className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                {downCount} down
              </span>
            )}
          </div>
        )}
      </div>

      {availableCategories.length > 1 && (
        <div className="flex flex-wrap gap-1 px-0.5 sm:px-0">
          <button
            type="button"
            onClick={() => setSelectedCategory('All')}
            className={`px-2 py-1 text-[10px] sm:text-[11px] font-mono font-semibold border transition-colors ${
              activeCategory === 'All'
                ? 'border-primary-container/50 bg-primary-container/15 text-primary-container'
                : 'border-white/10 bg-surface-container-high/40 text-on-surface-variant hover:text-on-surface'
            }`}
          >
            All ({gridRows.length})
          </button>
          {availableCategories.map((cat) => {
            const count = gridRows.filter((r) => r.category === cat).length;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-2 py-1 text-[10px] sm:text-[11px] font-mono font-semibold border transition-colors ${
                  activeCategory === cat
                    ? 'border-primary-container/50 bg-primary-container/15 text-primary-container'
                    : 'border-white/10 bg-surface-container-high/40 text-on-surface-variant hover:text-on-surface'
                }`}
              >
                {cat} ({count})
              </button>
            );
          })}
        </div>
      )}

      <div
        ref={scrollRef}
        className="border border-white/5 bg-outline-variant/10 overflow-x-auto custom-scrollbar max-h-[460px] sm:max-h-[520px] overflow-y-auto"
      >
        <table className="w-full border-collapse text-left">
          <thead className="sticky top-0 z-20 bg-surface-container-low">
            <tr>
              <th
                scope="col"
                className="sticky left-0 z-30 bg-surface-container-low w-[86px] min-w-[86px] max-w-[86px] sm:w-[155px] sm:min-w-[155px] sm:max-w-[155px] px-1.5 py-1.5 sm:px-2.5 sm:py-2 border-r border-b border-white/5 font-label text-[9.5px] sm:text-[11px] text-on-surface-variant uppercase tracking-wider align-middle"
              >
                Exercise
              </th>
              {cycles.map((cycle) => (
                <th
                  key={cycle.cycleKey}
                  scope="col"
                  className={`min-w-[70px] sm:min-w-[84px] px-1.5 py-1.5 sm:px-2 sm:py-2 border-r border-b border-white/5 last:border-r-0 text-center align-middle ${
                    cycle.isCurrent
                      ? 'bg-primary-container/10 ring-1 ring-inset ring-primary-container/40'
                      : cycle.isStarted
                        ? 'bg-surface-container-low'
                        : 'bg-surface-container-low/60'
                  }`}
                >
                  <div
                    className={`font-mono text-[9.5px] sm:text-[11px] font-bold leading-tight whitespace-nowrap ${
                      cycle.isCurrent
                        ? 'text-primary-container'
                        : cycle.isStarted
                          ? 'text-on-surface'
                          : 'text-on-surface-variant/60'
                    }`}
                  >
                    {cycle.label}
                  </div>
                  <div className="sm:hidden font-mono text-[8px] font-normal text-on-surface-variant/75 mt-0.5 leading-tight whitespace-nowrap tracking-tighter">
                    {cycle.shortDateRange}
                  </div>
                  <div className="hidden sm:block font-mono text-[9px] font-normal text-on-surface-variant/75 mt-0.5 leading-tight whitespace-nowrap tracking-tight">
                    {cycle.dateRange}
                  </div>
                </th>
              ))}
            </tr>
          </thead>

          <tbody>
            {groupedSections.length === 0 ? (
              <tr>
                <th
                  scope="row"
                  className="sticky left-0 z-10 bg-surface-container-low w-[86px] min-w-[86px] max-w-[86px] sm:w-[155px] sm:min-w-[155px] sm:max-w-[155px] px-1.5 py-2 sm:px-2.5 sm:py-2 border-r border-b border-white/5 text-[10px] sm:text-xs font-semibold text-on-surface-variant"
                >
                  {pendingStartLabel ? 'Waiting to start' : 'No saved lifts yet'}
                </th>
                {cycles.map((cycle) => (
                  <td
                    key={`empty-${cycle.cycleKey}`}
                    className={`px-1 py-2 sm:px-2 sm:py-2 border-r border-b border-white/5 last:border-r-0 text-center font-mono text-[9px] sm:text-[10px] italic ${
                      cycle.isCurrent
                        ? 'bg-primary-container/[0.04] text-on-surface-variant/60'
                        : 'bg-surface-container-low/60 text-on-surface-variant/40'
                    }`}
                  >
                    Not Done
                  </td>
                ))}
              </tr>
            ) : (
              groupedSections.map((section) => (
                <React.Fragment key={section.category}>
                  {activeCategory === 'All' && (
                    <tr>
                      <th
                        scope="row"
                        className="sticky left-0 z-10 bg-surface-container-high w-[86px] min-w-[86px] max-w-[86px] sm:w-[155px] sm:min-w-[155px] sm:max-w-[155px] px-1.5 py-1 sm:px-2.5 sm:py-1.5 border-r border-b border-white/10 text-[9px] sm:text-[10px] font-mono font-bold uppercase tracking-wider text-primary-container text-left"
                      >
                        {section.category} ({section.rows.length})
                      </th>
                      <td
                        colSpan={cycles.length}
                        className="bg-surface-container-high/40 border-b border-white/10"
                      />
                    </tr>
                  )}

                  {section.rows.map((row) => (
                    <tr key={row.key}>
                      <th
                        scope="row"
                        className="sticky left-0 z-10 bg-surface-container-low w-[86px] min-w-[86px] max-w-[86px] sm:w-[155px] sm:min-w-[155px] sm:max-w-[155px] px-1.5 py-1.5 sm:px-2.5 sm:py-2 border-r border-b border-white/5 align-middle text-left"
                      >
                        <div
                          className="text-[10px] sm:text-xs font-semibold text-on-surface leading-tight line-clamp-2 break-words"
                          title={row.name}
                        >
                          {row.name}
                        </div>
                      </th>

                      {row.cells.map((cell, idx) => {
                        const cycle = cycles[idx];
                        return (
                          <td
                            key={`${row.key}-${cycle.cycleKey}`}
                            className={`px-1 py-1.5 sm:px-1.5 sm:py-2 border-r border-b border-white/5 last:border-r-0 text-center align-middle font-mono whitespace-nowrap ${
                              cycle.isCurrent
                                ? 'bg-primary-container/[0.04]'
                                : cycle.isStarted
                                  ? 'bg-surface-container-low'
                                  : 'bg-surface-container-low/50'
                            }`}
                          >
                            {cell.status === 'upcoming' ? (
                              <span className="text-[9px] sm:text-[10px] text-on-surface-variant/35 italic">
                                Not Done
                              </span>
                            ) : cell.status === 'not_done' ? (
                              <span className="text-[9px] sm:text-[10px] text-on-surface-variant/50 italic">
                                Not Done
                              </span>
                            ) : (
                              <div className="flex flex-col items-center justify-center leading-tight">
                                <span className="text-[10px] sm:text-xs font-bold text-on-surface tracking-tight sm:tracking-normal">
                                  {formatBest(cell.agg)}
                                </span>
                                {cell.status === 'improving' && (
                                  <span className="text-[9px] sm:text-[10px] font-bold text-emerald-400 mt-0.5">
                                    ↑{cell.pct > 0.05 ? `+${cell.pct.toFixed(1)}%` : ' Up'}
                                  </span>
                                )}
                                {cell.status === 'backwards' && (
                                  <span className="text-[9px] sm:text-[10px] font-bold text-error mt-0.5">
                                    ↓{cell.pct < -0.05 ? `${cell.pct.toFixed(1)}%` : ' Down'}
                                  </span>
                                )}
                                {cell.status === 'same' && (
                                  <span className="text-[9px] sm:text-[10px] font-semibold text-primary-container mt-0.5">
                                    =Same
                                  </span>
                                )}
                                {cell.status === 'first' && startedCount > 1 && (
                                  <span className="text-[8.5px] sm:text-[9.5px] text-on-surface-variant/60 mt-0.5">
                                    <span className="sm:hidden">Base</span>
                                    <span className="hidden sm:inline">Baseline</span>
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </React.Fragment>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};


