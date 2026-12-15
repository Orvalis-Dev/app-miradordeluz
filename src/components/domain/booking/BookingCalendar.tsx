import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import {
  addDays, bookingHorizon, calendarDayStatus, calendarMonthDays, dayOfWeek, formatCalendarDay,
  formatCalendarMonth, monthStart, moveMonth, selectableDay, shiftMonth,
  type BookingDateRange, type CalendarSelection, type DayStatus,
} from "@utils/booking-calendar";
import type { BookingCabin } from "@utils/public-booking";

type Props = {
  today: string;
  month: string;
  onMonthChange: (month: string) => void;
  selected: CalendarSelection;
  mode: "entry" | "exit";
  onSelect: (day: string) => void;
  available: { cabin: BookingCabin; coverage: BookingDateRange } | null;
  loading: boolean;
  disabled: boolean;
  onClear: () => void;
  onClose: () => void;
};

const weekdays = [["lu", "Lunes"], ["ma", "Martes"], ["mi", "Miércoles"], ["ju", "Jueves"],
  ["vi", "Viernes"], ["sá", "Sábado"], ["do", "Domingo"]] as const;
const labels: Record<DayStatus, string> = {
  past: "fecha pasada", outside: "fuera del período de consulta", unknown: "disponibilidad sin verificar",
  occupied: "noche ocupada", unreachable: "no se puede salir este día con la entrada elegida",
  entry: "entrada disponible", exit: "salida disponible", "exit-only": "noche ocupada, solo salida",
};

export default function BookingCalendar({
  today, month, onMonthChange, selected, mode, onSelect, available, loading, disabled, onClear, onClose,
}: Props) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const moveFocus = useRef(false);
  const [focused, setFocused] = useState("");
  const horizon = bookingHorizon(today);
  const minDay = mode === "exit" ? addDays(selected.from || today, 1) : today;
  const maxDay = mode === "entry" ? addDays(horizon, -1) : horizon;
  const days = calendarMonthDays(month);
  const choice = mode === "exit" ? { from: selected.from, to: "" } : { from: "", to: "" };
  const states = days.map(day => calendarDayStatus(day, today, horizon,
    mode === "exit" && !selected.from ? { from: addDays(day, -1), to: "" } : choice, available));
  const firstInMonth = month < minDay ? minDay : month;
  const selectedDay = mode === "exit" ? selected.to : selected.from;
  const active = monthStart(focused) === month && focused >= minDay && focused <= maxDay ? focused
    : monthStart(selectedDay) === month && selectedDay >= minDay && selectedDay <= maxDay ? selectedDay : firstInMonth;

  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    ref.current?.querySelector<HTMLButtonElement>(`[data-calendar-day="${active}"]`)?.focus();
  }, [active, month]);

  function onDayKey(event: KeyboardEvent<HTMLButtonElement>, day: string) {
    let target: string;
    switch (event.key) {
      case "ArrowLeft": target = addDays(day, -1); break;
      case "ArrowRight": target = addDays(day, 1); break;
      case "ArrowUp": target = addDays(day, -7); break;
      case "ArrowDown": target = addDays(day, 7); break;
      case "Home": target = addDays(day, -dayOfWeek(day)); break;
      case "End": target = addDays(day, 6 - dayOfWeek(day)); break;
      case "PageUp": target = moveMonth(day, event.shiftKey ? -12 : -1); break;
      case "PageDown": target = moveMonth(day, event.shiftKey ? 12 : 1); break;
      default: return;
    }
    event.preventDefault();
    target = target < minDay ? minDay : target > maxDay ? maxDay : target;
    if (target === day) return;
    moveFocus.current = true;
    setFocused(target);
    if (monthStart(target) !== month) onMonthChange(monthStart(target));
  }

  return (
    <div ref={ref}>
      <div className="cabin-calendar__header">
        <button type="button" aria-label="Mes anterior" disabled={month <= monthStart(minDay)} onClick={() => onMonthChange(shiftMonth(month, -1))}>‹</button>
        <strong id={`${id}-month`} aria-live="polite">{formatCalendarMonth(month)}</strong>
        <button type="button" aria-label="Mes siguiente" disabled={month >= monthStart(maxDay)} onClick={() => onMonthChange(shiftMonth(month, 1))}>›</button>
      </div>
      <div className="cabin-calendar__week" aria-hidden="true">{weekdays.map(([short, name]) => <span key={name}>{short}</span>)}</div>
      <div className="cabin-calendar__days" role="grid" aria-labelledby={`${id}-month`} aria-busy={loading}>
        {Array.from({ length: 6 }, (_, row) => <div key={row} className="cabin-calendar__row" role="row">
          {days.slice(row * 7, row * 7 + 7).map((day, col) => {
            if (monthStart(day) !== month) return <div key={day} role="gridcell" aria-disabled="true" />;
            const status = states[row * 7 + col];
            const inPeriod = day >= minDay && day <= maxDay;
            const canSelect = !disabled && inPeriod && selectableDay(status) && (mode === "entry" || status !== "entry");
            const edge = day === selected.from || day === selected.to;
            const between = Boolean(selected.to && day > selected.from && day < selected.to);
            const detail = !inPeriod && status === "entry" ? "fuera del período de salida" : labels[status];
            const selectedLabel = edge ? (day === selected.from ? ", entrada elegida" : ", salida elegida") : between ? ", en la estadía elegida" : "";
            return <div key={day} role="gridcell" aria-selected={edge || between}>
              <button type="button" data-calendar-day={day} data-visual={status}
                data-between={between ? "" : undefined}
                aria-pressed={edge} aria-disabled={!canSelect} aria-current={day === today ? "date" : undefined}
                aria-label={`${formatCalendarDay(day)}, ${detail}${selectedLabel}`}
                tabIndex={day === active ? 0 : -1}
                onFocus={() => setFocused(day)}
                onKeyDown={event => onDayKey(event, day)}
                onClick={() => { if (canSelect) onSelect(day); }}>
                {Number(day.slice(-2))}
              </button>
            </div>;
          })}
        </div>)}
      </div>
      <div className="cabin-calendar__legend" aria-label="Leyenda">
        {[["entry", "Disponible"], ["occupied", "Ocupada"], ["selected", "Elegida"],
          ...(states.includes("exit-only") ? [["exit-only", "Solo salida"]] : []),
          ...(available?.cabin.verified_range !== undefined && states.includes("unknown") ? [["unknown", "Sin verificar"]] : [])].map(([visual, label]) => (
          <span key={visual}><span className="cabin-calendar__swatch" data-visual={visual} aria-hidden />{label}</span>
        ))}
      </div>
      <div className="cabin-calendar__notice" role="status">
        {loading ? "Actualizando disponibilidad…" : !available || available.cabin.verified_range === null ? "Disponibilidad sin verificar." : null}
      </div>
      <div className="cabin-calendar__footer">
        <button type="button" onClick={onClear}>Limpiar fechas</button>
        <button type="button" onClick={onClose}>Cerrar</button>
      </div>
    </div>
  );
}
