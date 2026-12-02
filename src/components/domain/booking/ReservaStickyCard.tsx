import { useEffect, useId, useRef, useState, type ComponentProps, type FormEvent } from "react";
import { AlertCircle, ArrowRight, Calendar as CalendarIcon, Check, CheckCircle2, ChevronDown, Clipboard, LoaderCircle, UserRound } from "lucide-react";
import { IconWhatsApp as WhatsAppIcon } from "@components/common/Icons";
import {
  ApiError, bookingContactErrors, bookingEndpoint, bookingToday,
  createBookingClient, createIdempotencyKey, isSavedBookingAttempt, isSavedReceipt, receiptWhatsappLink, stayWhatsappMessage, whatsappLink,
  type BookingAvailability, type BookingContact, type BookingPayload, type BookingReview, type BookingStay,
  type SavedBookingAttempt, type SavedBookingReceipt,
} from "@utils/public-booking";

import {
  addDays, bookingHorizon, calendarQuery, canCheckIn, canStay, formatCalendarDay, monthStart, type CalendarSelection,
} from "@utils/booking-calendar";
import BookingCalendar from "./BookingCalendar";
import "./booking-controls.css";

interface ReservaStickyCardProps {
  fixedCabin?: { name: string; id: number | null };
}

type LoadedAvailability =
  | { key: string; state: "error"; error: ApiError }
  | { key: string; state: "ready"; data: BookingAvailability };
type Attempt = { payload: BookingPayload; key: string };
type ContactErrors = Partial<Record<keyof BookingContact, string>>;
type Inquiry = { stay: BookingStay; cabinName: string; number: string | null | undefined };

const endpoint = bookingEndpoint(import.meta.env.PUBLIC_API_URL, import.meta.env.PUBLIC_BOOKING_TENANT_SLUG);
const receiptBase = endpoint ? `mirador:booking-receipt:v1:${endpoint}` : null;
const attemptBase = endpoint ? `mirador:booking-attempt:v1:${endpoint}` : null;
const booking = endpoint ? createBookingClient(endpoint) : null;
const emptySelection: CalendarSelection = { from: "", to: "" };
const blankContact: BookingContact = { name: "", phone: "" };
const money = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 2 });
const field = "min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-700 disabled:bg-slate-50";
const card = "rounded-2xl border border-slate-100 bg-white p-6 font-montserrat shadow-xl lg:p-8";
const cta = "inline-flex min-h-12 w-full items-center justify-center gap-3 rounded-xl bg-orange-700 px-4 py-4 text-center text-base font-bold uppercase text-white shadow-lg shadow-orange-200 transition-colors hover:bg-orange-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-700 disabled:cursor-not-allowed disabled:opacity-55 disabled:shadow-none";
const secondaryLink = "text-sm font-semibold text-slate-700 underline underline-offset-4 hover:text-orange-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-700";

function readSession<T>(key: string | null, validate: (value: unknown) => value is T): T | null {
  if (!key) return null;
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? "null");
    return validate(value) ? value : null;
  } catch {
    return null;
  }
}

function storeSession(key: string | null, value: SavedBookingReceipt | SavedBookingAttempt | null) {
  if (!key) return;
  try {
    if (value) sessionStorage.setItem(key, JSON.stringify(value));
    else sessionStorage.removeItem(key);
  } catch {
    // The receipt and attempt still stay in memory if storage is unavailable.
  }
}

function restoreSession<T extends SavedBookingReceipt | SavedBookingAttempt>(
  key: string | null, legacy: string | null, validate: (value: unknown) => value is T, fixedId: number | null | undefined,
): T | null {
  if (!key) return null;
  const matches = (value: T) => fixedId === undefined || ("stay" in value ? value.stay : value.review.stay).cabin_id === fixedId;
  const current = readSession(key, validate);
  if (current && matches(current)) return current;
  const previous = readSession(legacy, validate);
  if (!previous || !matches(previous)) return null;
  storeSession(key, previous);
  if (readSession(key, validate)) storeSession(legacy, null);
  return previous;
}

function dateLabel(value: string) {
  return value.split("-").reverse().join("/");
}

const dateTriggerFormat = new Intl.DateTimeFormat("es-AR", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

type StayDateProps = Omit<ComponentProps<typeof BookingCalendar>, "mode" | "onSelect" | "onClear" | "onClose"> & {
  onSelect: (selection: CalendarSelection) => void;
};

function StayDateFields({ selected, onSelect, ...calendar }: StayDateProps) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const entryTrigger = useRef<HTMLButtonElement>(null);
  const exitTrigger = useRef<HTMLButtonElement>(null);
  const [picker, setPicker] = useState<"entry" | "exit" | null>(null);

  function closePicker(trigger = picker) {
    setPicker(null);
    (trigger === "exit" ? exitTrigger : entryTrigger).current?.focus();
  }

  useEffect(() => {
    if (!picker) return;
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setPicker(null);
    }
    root.current?.querySelector<HTMLButtonElement>('[data-calendar-day][tabindex="0"]')?.focus();
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [picker]);

  function openPicker(next: "entry" | "exit") {
    if (picker === next) { closePicker(); return; }
    const date = next === "entry" ? selected.from || calendar.today : selected.to || addDays(selected.from || calendar.today, 1);
    calendar.onMonthChange(monthStart(date));
    setPicker(next);
  }

  return (
    <div ref={root} className="cabin-picker" onKeyDown={(event) => {
      if (event.key === "Escape" && picker) {
        event.preventDefault();
        event.stopPropagation();
        closePicker();
      }
    }}>
        <div className="cabin-dates__range">
          {([
            ["entry", "Entrada", "Check-in", selected.from, entryTrigger],
            ["exit", "Salida", "Check-out", selected.to, exitTrigger],
          ] as const).map(([key, label, placeholder, date, trigger]) => (
            <div className="cabin-dates__field" key={key}>
              <span id={`${id}-${key}-label`}>{label}</span>
              <button ref={trigger} type="button" className="cabin-dates__trigger"
                aria-labelledby={`${id}-${key}-label ${id}-${key}-value`}
                aria-controls={picker ? `${id}-calendar` : undefined} aria-haspopup="dialog" aria-expanded={picker === key}
                disabled={calendar.disabled} onClick={() => openPicker(key)}>
                <CalendarIcon size={15} strokeWidth={1.75} aria-hidden />
                <span id={`${id}-${key}-value`} title={date ? formatCalendarDay(date) : undefined}>
                  {date ? dateTriggerFormat.format(new Date(`${date}T12:00:00Z`)) : placeholder}
                </span>
              </button>
            </div>
          ))}
        </div>
        {picker ? <div id={`${id}-calendar`} role="dialog" aria-label={picker === "entry" ? "Calendario de entrada" : "Calendario de salida"}
          className="cabin-calendar">
          <BookingCalendar {...calendar} selected={selected} mode={picker} onSelect={(day) => {
            if (picker === "exit") {
              onSelect({ from: selected.from, to: day });
              closePicker("exit");
              return;
            }
            const keepExit = Boolean(calendar.available && selected.to &&
              canStay(calendar.available.cabin, calendar.available.coverage, { from: day, to: selected.to }));
            onSelect({ from: day, to: keepExit ? selected.to : "" });
            if (keepExit) closePicker("entry");
            else {
              const exitMonth = monthStart(addDays(day, 1));
              if (calendar.month !== exitMonth) calendar.onMonthChange(exitMonth);
              setPicker("exit");
            }
          }} onClear={() => { onSelect(emptySelection); closePicker("entry"); }} onClose={() => closePicker()} />
        </div> : null}
    </div>
  );
}

function GuestsField({ value, min, max, disabled, onChange }: {
  value: string; min: number; max: number; disabled: boolean; onChange: (value: string) => void;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const initialIndex = useRef(0);
  const [open, setOpen] = useState(false);
  const expanded = open && !disabled;
  const options = Array.from({ length: max - min + 1 }, (_, offset) => min + offset);
  const label = (count: number) => `${count} ${count === 1 ? "persona" : "personas"}`;
  const listOptions = () => Array.from(root.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? []);
  function close(restore = true) {
    setOpen(false);
    if (restore) trigger.current?.focus();
  }
  function show(initial = 0) {
    const selectedIndex = options.findIndex(count => String(count) === value);
    initialIndex.current = selectedIndex < 0 ? initial : selectedIndex;
    setOpen(true);
  }
  useEffect(() => {
    if (!expanded) return;
    listOptions()[initialIndex.current]?.focus();
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [expanded]);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);

  return <div className="cabin-dates__guests" ref={root} onBlur={event => {
    if (expanded && event.relatedTarget && !root.current?.contains(event.relatedTarget)) close(false);
  }}>
    <span id={`${id}-label`}>Personas</span>
    <button ref={trigger} type="button" className="cabin-dates__trigger cabin-guests__trigger"
      disabled={disabled} aria-haspopup="listbox" aria-expanded={expanded} aria-controls={`${id}-options`}
      aria-labelledby={`${id}-label ${id}-value`}
      onClick={() => expanded ? close() : show()}
      onKeyDown={event => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          show(event.key === "ArrowUp" ? options.length - 1 : 0);
        }
      }}>
      <UserRound size={16} strokeWidth={1.75} aria-hidden />
      <span id={`${id}-value`}>{value ? label(Number(value)) : "Seleccionar"}</span>
      <ChevronDown className="cabin-guests__chevron" size={16} aria-hidden />
    </button>
    <div id={`${id}-options`} className="cabin-guests__options" role="listbox" aria-labelledby={`${id}-label`}
      hidden={!expanded} onKeyDown={event => {
        if (event.key === "Escape") { event.preventDefault(); close(); return; }
        if (event.key === "Tab") {
          trigger.current?.focus();
          close(false);
          return;
        }
        const nodes = listOptions();
        const current = nodes.indexOf(event.target as HTMLButtonElement);
        const next = event.key === "ArrowDown" ? Math.min(current + 1, nodes.length - 1)
          : event.key === "ArrowUp" ? Math.max(0, current - 1)
          : event.key === "Home" ? 0 : event.key === "End" ? nodes.length - 1 : -1;
        if (next >= 0) { event.preventDefault(); nodes[next]?.focus(); }
      }}>
      {options.map(count => <button key={count} type="button" role="option" tabIndex={-1}
        aria-selected={String(count) === value} onClick={() => { onChange(String(count)); close(); }}>{label(count)}</button>)}
    </div>
  </div>;
}

function requestError(error: unknown) {
  return error instanceof ApiError ? error : new ApiError("No pudimos completar la consulta. Volvé a intentar.", 0);
}

function FormNotice({ children }: { children: React.ReactNode }) {
  return <p role="alert" className="flex items-start gap-2 rounded-xl border border-orange-200 bg-orange-50 p-3 text-sm text-orange-950"><AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />{children}</p>;
}

function ContactLink() {
  return <a className={secondaryLink} href="/contacto">Consultar por otro medio</a>;
}

function Receipt({ value, onNew }: { value: SavedBookingReceipt; onNew: () => void }) {
  const { receipt, stay, cabinName } = value;
  const [copyMessage, setCopyMessage] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  const whatsapp = receiptWhatsappLink(value);

  async function copy() {
    try {
      await navigator.clipboard.writeText(receipt.reference);
      setCopyMessage("Referencia copiada.");
    } catch {
      ref.current?.select();
      setCopyMessage("Seleccionamos la referencia. Podés copiarla manualmente.");
    }
  }

  return (
    <div className="space-y-5">
      <div role="status" className="space-y-2">
        <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-orange-900"><CheckCircle2 className="size-4" aria-hidden /> Solicitud registrada</p>
        <h2 className="text-xl font-bold tracking-tight text-slate-900">Tu estadía está pendiente de confirmación</h2>
        <p className="text-sm text-slate-600">{cabinName} · {dateLabel(stay.check_in_date)} a {dateLabel(stay.check_out_date)} · {stay.num_guests} huéspedes.</p>
      </div>
      <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4">
        <label className="text-xs font-semibold text-slate-700" htmlFor="booking-reference">Referencia de solicitud</label>
        <div className="flex flex-wrap items-center gap-2">
          <input ref={ref} id="booking-reference" className="min-w-0 flex-1 rounded border-0 bg-transparent p-0 font-mono text-sm font-bold text-slate-900" readOnly value={receipt.reference} />
          <button type="button" onClick={copy} className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"><Clipboard className="size-4" aria-hidden />Copiar</button>
        </div>
        <p role="status" className="text-xs text-slate-600">{copyMessage}</p>
      </div>
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div><dt className="text-xs text-slate-600">Seña estimada</dt><dd className="font-bold tabular-nums text-slate-900">{money.format(receipt.deposit)}</dd></div>
        <div><dt className="text-xs text-slate-600">Total cotizado</dt><dd className="font-bold tabular-nums text-slate-900">{money.format(receipt.total)}</dd></div>
      </dl>
      <p className="text-sm font-medium text-slate-700">La solicitud no retiene las fechas. Acordá los próximos pasos con el alojamiento por WhatsApp.</p>
      {whatsapp ? <>
        <a href={whatsapp} target="_blank" rel="noopener noreferrer" className={cta}><WhatsAppIcon className="size-5" />Continuar por WhatsApp</a>
        <p className="text-xs text-slate-600">Si WhatsApp no abre, tu solicitud sigue registrada. Guardá la referencia para comunicarte por otro medio.</p>
      </> : <ContactLink />}
      <button type="button" className={secondaryLink} onClick={onNew}>Hacer una nueva consulta</button>
    </div>
  );
}

export default function ReservaStickyCard({ fixedCabin }: ReservaStickyCardProps) {
  const id = useId();
  const fixedId = fixedCabin?.id;
  const scope = fixedId === undefined ? "all" : fixedId;
  const storageKey = receiptBase && scope !== null ? `${receiptBase}:${scope}` : null;
  const attemptKey = attemptBase && scope !== null ? `${attemptBase}:${scope}` : null;
  const [loaded, setLoaded] = useState<LoadedAvailability | null>(null);
  const [catalog, setCatalog] = useState<BookingAvailability["cabins"] | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [cabin, setCabin] = useState("");
  const [selected, setSelected] = useState(emptySelection);
  const [guests, setGuests] = useState("");
  const [review, setReview] = useState<BookingReview | null>(null);
  const [inquiry, setInquiry] = useState<Inquiry | null>(null);
  const [contact, setContact] = useState<BookingContact>(blankContact);
  const [contactErrors, setContactErrors] = useState<ContactErrors>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"quote" | "request" | null>(null);
  const [unresolved, setUnresolved] = useState(false);
  const [result, setResult] = useState<SavedBookingReceipt | null>(null);
  const [recovering, setRecovering] = useState(false);
  const attempt = useRef<Attempt | null>(null);
  const restoredKey = useRef<string | null>(null);
  const actionLock = useRef(false);
  const today = bookingToday();
  const [month, setMonth] = useState(() => monthStart(today));
  const visibleMonth = month < monthStart(today) ? monthStart(today) : month;
  const { from, to } = selected;
  const { from: rangeFrom, to: rangeTo } = calendarQuery(today, visibleMonth, 1, selected, true);
  const coverage = { from: rangeFrom, to: rangeTo };
  const chosenId = fixedId === undefined ? Number(cabin) : fixedId;
  const configured = Boolean(booking && fixedId !== null);
  const requestKey = `${chosenId}:${rangeFrom}:${rangeTo}:${refresh}`;
  const availability = loaded?.key === requestKey ? loaded : null;
  const availableCabin = availability?.state === "ready" ? availability.data.cabins.find((entry) => entry.id === chosenId) : null;
  const catalogCabin = catalog?.find((entry) => entry.id === chosenId);
  const stayFieldsDisabled = busy != null || !availableCabin;
  const rangeReady = Boolean(availableCabin && from >= today && canStay(availableCabin, coverage, selected));
  const minGuests = catalogCabin?.minimum_guests ?? 1;
  const maxGuests = catalogCabin?.capacity ?? minGuests;
  const validGuests = Boolean(guests) && Number(guests) >= minGuests && Number(guests) <= maxGuests;
  const contactComplete = Object.keys(bookingContactErrors(contact)).length === 0;

  useEffect(() => {
    if (!catalogCabin || review || inquiry) return;
    setGuests((current) => current ? String(Math.max(minGuests, Math.min(maxGuests, Number(current)))) : "");
  }, [catalogCabin, minGuests, maxGuests, review, inquiry]);

  useEffect(() => {
    const receipt = restoreSession(storageKey, receiptBase, isSavedReceipt, fixedId);
    if (receipt) { setResult(receipt); return; }
    const pending = restoreSession(attemptKey, attemptBase, isSavedBookingAttempt, fixedId);
    if (!pending) return;
    setReview(pending.review);
    setCabin(String(pending.review.stay.cabin_id));
    setSelected({ from: pending.review.stay.check_in_date, to: pending.review.stay.check_out_date });
    setGuests(String(pending.review.stay.num_guests));
    restoredKey.current = pending.key;
    setRecovering(true);
  }, [attemptKey, fixedId, storageKey]);

  useEffect(() => {
    if (!booking || !configured || result || review || inquiry) return;
    const abort = new AbortController();
    booking.availability({ from: rangeFrom, to: rangeTo }, abort.signal).then((data) => {
      if (abort.signal.aborted) return;
      setCatalog(data.cabins);
      setLoaded({ key: requestKey, state: "ready", data });
    }).catch((failure: unknown) => {
      if (!abort.signal.aborted) setLoaded({ key: requestKey, state: "error", error: requestError(failure) });
    });
    return () => abort.abort();
  }, [configured, rangeFrom, rangeTo, requestKey, result, review, inquiry]);

  useEffect(() => {
    if (!configured || result || review || inquiry) return;
    const refreshVisible = () => {
      if (!document.hidden && !actionLock.current) setRefresh((count) => count + 1);
    };
    document.addEventListener("visibilitychange", refreshVisible);
    const timer = window.setInterval(refreshVisible, 60_000);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [configured, result, review, inquiry]);

  useEffect(() => {
    if (review || inquiry || busy || !from || availability?.state !== "ready") return;
    const covered = availableCabin && from >= today &&
      (to ? canStay(availableCabin, { from: rangeFrom, to: rangeTo }, { from, to })
        : canCheckIn(availableCabin, { from: rangeFrom, to: rangeTo }, from));
    if (!covered) {
      setSelected(emptySelection);
      setError("Las fechas elegidas ya no están disponibles. Volvé a elegir la estadía.");
    }
  }, [availability, availableCabin, busy, from, rangeFrom, rangeTo, review, inquiry, to, today]);

  function clearReview() {
    attempt.current = null;
    restoredKey.current = null;
    storeSession(attemptKey, null);
    setRecovering(false);
    setReview(null);
    setInquiry(null);
    setError("");
    setContactErrors({});
  }

  function refreshCalendar() {
    setRefresh((count) => count + 1);
  }

  function navigateCalendar(next: string) {
    if (next === visibleMonth) return;
    setMonth(next);
    refreshCalendar();
  }

  function rejectChangedStay(message = "Las fechas elegidas ya no están disponibles. Volvé a elegir la estadía.") {
    clearReview();
    setSelected(emptySelection);
    setError(message);
    refreshCalendar();
  }

  async function findFreshCabin(stay: BookingStay) {
    const range = { from: stay.check_in_date, to: stay.check_out_date };
    const current = await booking!.availability(range);
    const chosen = current.cabins.find((entry) => entry.id === stay.cabin_id);
    return chosen && (chosen.minimum_guests ?? 1) <= stay.num_guests && chosen.capacity >= stay.num_guests
      && canStay(chosen, range, range) ? { cabin: chosen, number: current.whatsapp_number } : null;
  }

  async function checkStay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!booking || actionLock.current || !availableCabin || !rangeReady) return;
    const numGuests = Number(guests);
    const currentDate = bookingToday();
    if (from < currentDate || to > bookingHorizon(currentDate) || !Number.isInteger(numGuests) || numGuests < minGuests || numGuests > maxGuests) {
      setError("Revisá las fechas y la capacidad de la cabaña.");
      return;
    }
    const stay = { cabin_id: availableCabin.id, check_in_date: from, check_out_date: to, num_guests: numGuests };
    actionLock.current = true;
    clearReview();
    setBusy("quote");
    let chosen: Awaited<ReturnType<typeof findFreshCabin>> = null;
    try {
      chosen = await findFreshCabin(stay);
      if (!chosen) {
        rejectChangedStay("La cabaña ya no está disponible para esas fechas y cantidad de huéspedes. Volvé a elegir la estadía.");
        return;
      }
      const quote = await booking.quote(stay);
      if (!quote.is_available) {
        rejectChangedStay();
        return;
      }
      setReview({ quote, stay, cabinName: fixedCabin?.name ?? chosen.cabin.name });
    } catch (failure) {
      const apiError = requestError(failure);
      if (apiError.fields.pricing && chosen) setInquiry({ stay, number: chosen.number, cabinName: fixedCabin?.name ?? chosen.cabin.name });
      else if (apiError.fields.availability) rejectChangedStay(apiError.message);
      else if (apiError.fields.cabin_id || apiError.status === 404) rejectChangedStay();
      else setError(apiError.message);
    } finally {
      actionLock.current = false;
      setBusy(null);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const selectedStay = review ?? inquiry;
    if (!booking || !selectedStay || actionLock.current ||
      (fixedId !== undefined && selectedStay.stay.cabin_id !== fixedId)) return;
    const cleaned = { name: contact.name.trim(), phone: contact.phone.trim() };
    const fields = bookingContactErrors(cleaned);
    setContactErrors(fields);
    if (Object.keys(fields).length && !attempt.current) return;
    actionLock.current = true;
    setBusy("request");
    setError("");
    try {
      if (!review && inquiry) {
        const fresh = await findFreshCabin(inquiry.stay);
        if (inquiry.stay.check_in_date < bookingToday() || !fresh) {
          rejectChangedStay();
          return;
        }
        const link = whatsappLink(fresh.number ?? inquiry.number, stayWhatsappMessage(inquiry.stay, inquiry.cabinName, cleaned.name, true));
        if (link) window.location.assign(link);
        else setError("El WhatsApp del alojamiento no está disponible. Consultá por otro medio.");
        return;
      }
      if (!review) return;
      // A replay must reach the server with the original key and body even if inventory changed.
      // The PMS resolves idempotency first; it revalidates availability atomically for new requests.
      if (!attempt.current && !restoredKey.current) {
        if (review.stay.check_in_date < bookingToday() || !await findFreshCabin(review.stay)) {
          rejectChangedStay();
          return;
        }
      }
      const current = attempt.current ?? { payload: { ...review.stay, price_token: review.quote.price_token, client: cleaned }, key: restoredKey.current ?? createIdempotencyKey() };
      attempt.current = current;
      // Persist the key and quote only. The guest re-enters contact data after reload.
      storeSession(attemptKey, { key: current.key, review });
      const receipt = await booking.request(current.payload, current.key);
      const saved = { receipt, cabinName: review.cabinName, stay: review.stay };
      if (!isSavedReceipt(saved)) throw new ApiError("No pudimos leer la constancia de la solicitud.", 0);
      storeSession(storageKey, saved);
      storeSession(attemptKey, null);
      restoredKey.current = null;
      setRecovering(false);
      setResult(saved);
      setReview(null);
      setContact(blankContact);
      setUnresolved(false);
      attempt.current = null;
      const link = receiptWhatsappLink(saved, cleaned.name);
      if (link) window.location.assign(link);
    } catch (failure) {
      const apiError = requestError(failure);
      if (apiError.status === 422) {
        setUnresolved(false);
        const key = attempt.current?.key ?? restoredKey.current;
        attempt.current = null;
        if (apiError.fields.idempotency_key && key) {
          restoredKey.current = key;
          setRecovering(true);
          setError("La solicitud ya se registró con otros datos. Ingresá exactamente el nombre y teléfono originales, o contactá al alojamiento.");
        } else if (apiError.fields.availability) {
          rejectChangedStay(apiError.message);
        } else if (apiError.fields.cabin_id) {
          rejectChangedStay();
        } else if (apiError.fields.price_token) {
          clearReview();
          setError(apiError.message);
          refreshCalendar();
        } else {
          if (recovering || unresolved) {
            restoredKey.current = key;
            setRecovering(true);
          } else storeSession(attemptKey, null);
          const validationFields = Object.fromEntries(Object.entries(apiError.fields).filter(([key]) => key.startsWith("client.")).map(([key, messages]) => [key.slice(7), messages[0]]));
          setContactErrors(validationFields);
          setError(apiError.message);
        }
      } else if (!attempt.current && !restoredKey.current) {
        setError(apiError.message);
      } else if (apiError.status === 0 || apiError.status >= 500 || apiError.status === 429 || apiError.status < 400 || unresolved) {
        setUnresolved(true);
        setError(`${apiError.message} Reintentá desde este paso: usaremos la misma referencia de envío para no duplicar la solicitud.`);
      } else {
        attempt.current = null;
        if (apiError.status === 404 && !recovering) rejectChangedStay();
        else {
          if (!recovering) storeSession(attemptKey, null);
          setError(apiError.message);
        }
      }
    } finally {
      actionLock.current = false;
      setBusy(null);
    }
  }

  if (result) return <section className={card}><Receipt value={result} onNew={() => {
    storeSession(storageKey, null);
    setSelected(emptySelection);
    setMonth(monthStart(today));
    refreshCalendar();
    setResult(null);
  }} /></section>;

  return (
    <section data-cabin-consultation className={card} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="mb-4 text-lg font-bold text-slate-900">Disponibilidad y tarifas</h2>
      {!review && !inquiry ? <ul className="mb-8 space-y-3 text-sm font-semibold text-slate-700">
        {["Confirmación por WhatsApp", "Atención 24/7"].map((label) => <li key={label} className="flex items-center gap-2.5">
          <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-full bg-green-100 text-green-700"><Check className="size-3.5" strokeWidth={3} /></span>
          {label}
        </li>)}
      </ul> : null}
      {review || inquiry || configured ? <>
          {!review && !inquiry ? <form onSubmit={checkStay} aria-busy={!availability}>
            {!fixedCabin ? <div className="mb-4 space-y-1">
              <label htmlFor={`${id}-cabin`} className="text-sm font-semibold text-slate-800">Cabaña</label>
              <select id={`${id}-cabin`} className={field} required value={catalogCabin ? cabin : ""} disabled={busy != null || !catalog?.length} onChange={(event) => {
                clearReview();
                setCabin(event.target.value);
                setSelected(emptySelection);
                setMonth(monthStart(today));
                setGuests("");
                refreshCalendar();
              }}>
                <option value="">Elegí una cabaña</option>
                {catalog?.map((entry) => <option key={entry.id} value={entry.id}>{entry.name} · hasta {entry.capacity}</option>)}
              </select>
            </div> : null}
            <fieldset className="cabin-dates">
              <legend>Fechas de tu estadía</legend>
              <StayDateFields today={today} month={visibleMonth} onMonthChange={navigateCalendar}
                selected={selected} onSelect={(value) => { setSelected(value); setError(""); }}
                available={availableCabin ? { cabin: availableCabin, coverage } : null} loading={!availability} disabled={stayFieldsDisabled} />
              <GuestsField value={guests} min={minGuests} max={maxGuests} disabled={stayFieldsDisabled}
                onChange={value => { setGuests(value); setError(""); }} />
              <p className="cabin-dates__hint">Las fechas elegidas se agregan al mensaje. La disponibilidad se confirma por WhatsApp.</p>
            </fieldset>
            {availability?.state === "error" ? <div className="mb-4 space-y-2">
              <FormNotice>{availability.error.message}</FormNotice>
              <div className="flex flex-wrap gap-3">
                {availability.error.status !== 404 && availability.error.status !== 403 ? <button className={secondaryLink} type="button" onClick={refreshCalendar}>Reintentar consulta</button> : null}
                <ContactLink />
              </div>
            </div> : availability?.state === "ready" && (!catalog?.length || (fixedCabin && !availableCabin)) ? <div className="mb-4 space-y-2">
              <FormNotice>{fixedCabin ? "La solicitud en línea no está disponible para esta cabaña." : "No hay cabañas habilitadas para solicitudes en línea."}</FormNotice>
              <ContactLink />
            </div> : null}
            {error ? <div className="mb-4"><FormNotice>{error}</FormNotice></div> : null}
            {!error && availableCabin?.verified_range === null ? <div className="mb-4">
              <FormNotice>No pudimos verificar la disponibilidad de esta cabaña. Volvé a intentar en unos minutos.</FormNotice>
              <button type="button" className={secondaryLink} onClick={refreshCalendar}>Reintentar disponibilidad</button>
            </div> : null}
            <button className={cta} type="submit" disabled={busy != null || !rangeReady || !validGuests}>{busy === "quote" ? <><LoaderCircle className="size-4 animate-spin" aria-hidden />Consultando…</> : <>Continuar <ArrowRight className="size-4" aria-hidden /></>}</button>
          </form> : <form className="space-y-4" onSubmit={submit}>
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div className="flex flex-wrap justify-between gap-2">
                <p className="text-sm font-bold text-slate-900">{(review ?? inquiry)?.cabinName}</p>
                {!unresolved && !recovering ? <button type="button" className={secondaryLink} disabled={busy != null} onClick={() => { clearReview(); refreshCalendar(); }}>Cambiar fechas</button> : null}
              </div>
              {review ? <>
              <p className="text-xs text-slate-600">{dateLabel(review.stay.check_in_date)} – {dateLabel(review.stay.check_out_date)} · {review.quote.nights} {review.quote.nights === 1 ? "noche" : "noches"} · {review.stay.num_guests} huéspedes</p>
              <p className="text-xs text-slate-600">Entrada {review.quote.check_in_time} · Salida {review.quote.check_out_time}</p>
              </> : inquiry ? <>
                <p className="text-xs text-slate-600">{dateLabel(inquiry.stay.check_in_date)} – {dateLabel(inquiry.stay.check_out_date)} · {inquiry.stay.num_guests} huéspedes</p>
                <p className="text-sm text-slate-700">La tarifa no está publicada para esas fechas y cantidad de huéspedes. Consultala con el alojamiento.</p>
              </> : null}
            </div>
            {recovering && !unresolved ? <FormNotice>Hay un envío sin verificar en esta pestaña. Volvé a ingresar los datos originales para recuperar su resultado sin duplicarlo.</FormNotice> : null}
            <div className="space-y-3">
              <p className="text-sm font-bold text-slate-900">Datos del responsable</p>
              {([
                { name: "name", label: "Nombre completo", type: "text", autoComplete: "name", maxLength: 255 },
                { name: "phone", label: "Teléfono con código de área", type: "tel", autoComplete: "tel", maxLength: 35 },
              ] as const).map((input) => <div key={input.name} className="space-y-1">
                <label htmlFor={`${id}-${input.name}`} className="text-sm font-semibold text-slate-800">{input.label}</label>
                <input id={`${id}-${input.name}`} className={field} type={input.type} autoComplete={input.autoComplete} required
                  maxLength={input.maxLength} value={contact[input.name] ?? ""} disabled={busy != null || unresolved}
                  aria-invalid={Boolean(contactErrors[input.name])} aria-describedby={contactErrors[input.name] ? `${id}-error-${input.name}` : undefined}
                  onChange={(event) => {
                    setContact((previous) => ({ ...previous, [input.name]: event.target.value }));
                    setContactErrors((previous) => ({ ...previous, [input.name]: undefined }));
                  }}
                  onBlur={() => {
                    if (contact[input.name]?.trim()) {
                      const message = bookingContactErrors(contact)[input.name];
                      setContactErrors((previous) => ({ ...previous, [input.name]: message }));
                    }
                  }} />
                {contactErrors[input.name] ? <p id={`${id}-error-${input.name}`} className="text-xs text-orange-950">{contactErrors[input.name]}</p> : null}
              </div>)}
            </div>
            {review && contactComplete ? <dl className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm" aria-live="polite">
              <div><dt className="text-xs font-medium text-slate-600">Total de la estadía</dt><dd className="mt-1 font-bold tabular-nums text-slate-900">{money.format(review.quote.total)}</dd></div>
              <div><dt className="text-xs font-medium text-slate-600">Seña</dt><dd className="mt-1 font-bold tabular-nums text-slate-900">{money.format(review.quote.deposit)}</dd></div>
            </dl> : null}
            {error ? <FormNotice>{error}</FormNotice> : null}
            <p className="text-xs text-slate-600">{inquiry ? "La consulta no confirma ni retiene fechas." : "Usaremos tus datos para gestionar esta solicitud. Enviar no confirma la reserva ni realiza un pago."}</p>
            <button className={cta} type="submit" disabled={busy != null || (!contactComplete && !unresolved)}>{busy === "request" ? <><LoaderCircle className="size-4 animate-spin" aria-hidden />{inquiry ? "Verificando fechas…" : "Guardando solicitud…"}</> : unresolved || recovering ? "Reintentar la misma solicitud" : <><WhatsAppIcon className="size-5" />{inquiry ? "Consultar por WhatsApp" : "Confirmar reserva"}</>}</button>
          </form>}
          {!review && !inquiry ? <span role="status" className="sr-only">{!availability ? "Consultando disponibilidad…" : ""}</span> : null}
        </> : <><p className="text-sm text-slate-700">La solicitud en línea no está disponible{fixedCabin ? " para esta cabaña" : ""}.</p><ContactLink /></>}
      <p className="mt-4 text-center text-xs font-medium italic text-slate-600">Respuesta rápida. Hablás directo con los dueños, sin comisiones.</p>
    </section>
  );
}
