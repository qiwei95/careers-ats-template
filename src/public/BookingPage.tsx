// the candidate's private page for choosing an Interview time (/book/<code>).

import { useEffect, useMemo, useState } from "react";
import { CalendarCheck, Clock, MapPin, Video } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Lang } from "../../shared/jobs";
import { ApiError, api } from "../api";
import { Container, Layout, careersFocus, careersPrimary, setTitle } from "./common";
import { BRAND, TZ_OFFSET_MS, TZ_LABEL_ZH } from "../../shared/brand";

interface View {
  state: "open" | "booked" | "expired" | "closed";
  lang: Lang;
  name: string;
  job_title: string;
  mode: "online" | "onsite";
  duration_min: number;
  location: string;
  note_sent: boolean;
  expires_at?: number;
  slots?: number[];
  /** Times could not be loaded right now (for example a calendar problem on our side). */
  unavailable?: boolean;
  booked?: { start_at: number; meet_link: string; location: string };
  can_change?: boolean;
}

const TZ = BRAND.timeZone;

const TEXT = {
  zh: {
    title: "选择面试时间",
    hello: (n: string) => (n ? `${n} 你好，` : "你好，"),
    intro: (job: string) => `谢谢你申请 ${BRAND.name}「${job}」这个岗位。请选一个你方便的面试时间（${TZ_LABEL_ZH}）。`,
    online: "线上面试（Google Meet）",
    onsite: "到办公室面试",
    minutes: (m: number) => `${m} 分钟`,
    pickDay: "选择日期",
    pickTime: "选择时间",
    confirm: (when: string) => `确认：${when}`,
    booking: "正在确认…",
    noSlots: "目前没有可以选的时间。请在下面告诉我们你方便的时间，我们会再联系你。",
    noneWork: "这些时间都不方便？",
    noteLabel: "告诉我们你方便的日子和时间",
    notePlaceholder: "例如：下周二或周四下午 2 点后",
    sendNote: "送出",
    noteSent: "谢谢，我们已经收到你的留言，会再联系你。",
    booked: "面试时间已确认",
    bookedText: "我们也会用 Email / Google Calendar 邀请发详细资料给你。",
    meet: "会议链接",
    meetLater: "会议链接会在邀请里发给你",
    place: "地点",
    change: "更改时间",
    changeHint: "只可以更改一次。",
    cancelChange: "不改了",
    expired: "这个链接已经过期了。请回复我们的 WhatsApp 或 Email，我们会再发新的链接给你。",
    closed: `这个链接已经不能用了。如有问题，请联系 ${BRAND.contactEmail}。`,
    invalid: "找不到这个链接，请检查网址是否完整。",
    taken: "抱歉，这个时间刚被选走了，请选另一个时间。",
    error: "出错了，请再试一次。",
    loading: "载入中…",
    recorded: "面试可能会录音，并由 AI 整理逐字稿和摘要给面试官参考。如果你不同意录音，请回复我们的 WhatsApp 或 Email。",
  },
  en: {
    title: "Choose your interview time",
    hello: (n: string) => (n ? `Hi ${n},` : "Hi,"),
    intro: (job: string) => `Thank you for applying for the ${job} position at ${BRAND.name}. Please choose an interview time that suits you (${BRAND.timeZoneLabel.en}).`,
    online: "Online interview (Google Meet)",
    onsite: "In person",
    minutes: (m: number) => `${m} minutes`,
    pickDay: "Choose a day",
    pickTime: "Choose a time",
    confirm: (when: string) => `Confirm: ${when}`,
    booking: "Confirming…",
    noSlots: "There are no times to choose right now. Tell us below when you are free, and we will contact you.",
    noneWork: "None of these times work?",
    noteLabel: "Tell us which days and times suit you",
    notePlaceholder: "For example: next Tuesday or Thursday after 2 pm",
    sendNote: "Send",
    noteSent: "Thank you. We received your message and will contact you.",
    booked: "Your interview is booked",
    bookedText: "We will also send the details by email / Google Calendar invitation.",
    meet: "Meeting link",
    meetLater: "The meeting link will be in your invitation",
    place: "Location",
    change: "Change the time",
    changeHint: "You can change it once.",
    cancelChange: "Keep this time",
    expired: "This link has expired. Reply to our WhatsApp message or email, and we will send you a new link.",
    closed: `This link can no longer be used. If you have questions, email ${BRAND.contactEmail}.`,
    invalid: "We couldn't find this link. Please check that the address is complete.",
    taken: "Sorry, that time was just taken. Please choose another.",
    error: "Something went wrong. Please try again.",
    loading: "Loading…",
    recorded: "We may record the interview, and an AI service makes a transcript and summary for the interviewers. If you do not agree to the recording, reply to our WhatsApp message or email.",
  },
};

const fmt = (lang: Lang, ms: number, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(lang === "zh" ? "zh-Hans-MY" : BRAND.locale, { timeZone: TZ, ...opts }).format(new Date(ms));
const dayKey = (ms: number) => new Date(ms + TZ_OFFSET_MS).toISOString().slice(0, 10);
const dayLabel = (lang: Lang, ms: number) => fmt(lang, ms, { weekday: "short", day: "numeric", month: "short" });
const timeLabel = (lang: Lang, ms: number) => fmt(lang, ms, { hour: "numeric", minute: "2-digit", hour12: true });
const fullLabel = (lang: Lang, ms: number) => fmt(lang, ms, { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", hour12: true });

export function BookingPage({ lang: urlLang, rest, token }: { lang: Lang; rest: string; token: string }) {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lang: Lang = urlLang;
  const s = TEXT[lang];
  useEffect(() => setTitle(s.title, lang), [lang, s.title]);

  const load = () =>
    api<View>(`/api/public/booking/${encodeURIComponent(token)}`)
      .then((v) => {
        setView(v);
        setError(null);
      })
      .catch((e: ApiError) => setError(e.status === 404 ? s.invalid : e.status === 502 ? s.noSlots : s.error));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  return (
    <Layout lang={lang} rest={rest}>
      <Container className="max-w-2xl py-10 sm:py-14">
        <h1 className="text-2xl font-bold tracking-tight text-careers-navy sm:text-3xl">{s.title}</h1>
        {!view && !error && <p className="mt-6 text-careers-muted">{s.loading}</p>}
        {error && <p className="mt-6 rounded-xl bg-white p-5 text-careers-ink shadow-sm">{error}</p>}
        {view && <Body view={view} lang={lang} token={token} onChange={setView} reload={load} />}
      </Container>
    </Layout>
  );
}

function Body({ view, lang, token, onChange, reload }: { view: View; lang: Lang; token: string; onChange: (v: View) => void; reload: () => void }) {
  const s = TEXT[lang];
  const [changing, setChanging] = useState(false);
  if (view.state === "expired" || view.state === "closed")
    return <p className="mt-6 rounded-xl bg-white p-5 text-careers-ink shadow-sm">{view.state === "expired" ? s.expired : s.closed}</p>;

  const facts = (
    <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm text-careers-muted">
      <li className="flex items-center gap-1.5">
        {view.mode === "online" ? <Video className="size-4" /> : <MapPin className="size-4" />}
        {view.mode === "online" ? s.online : s.onsite}
      </li>
      <li className="flex items-center gap-1.5">
        <Clock className="size-4" />
        {s.minutes(view.duration_min)}
      </li>
      {view.location && (
        <li className="flex items-center gap-1.5">
          <MapPin className="size-4" />
          {view.location}
        </li>
      )}
      {view.mode === "online" && <li className="basis-full text-xs">{s.recorded}</li>}
    </ul>
  );

  if (view.state === "booked" && view.booked && !changing)
    return (
      <div className="mt-6 space-y-4">
        <div className="rounded-xl bg-white p-5 shadow-sm">
          <p className="flex items-center gap-2 font-bold text-careers-navy">
            <CalendarCheck className="size-5 text-emerald-600" /> {s.booked}
          </p>
          <p className="mt-3 text-lg font-semibold">{fullLabel(lang, view.booked.start_at)}</p>
          <p className="text-sm text-careers-muted">{view.job_title}</p>
          {facts}
          {view.mode === "online" && (
            <p className="mt-3 text-sm">
              {s.meet}:{" "}
              {view.booked.meet_link ? (
                <a href={view.booked.meet_link} className="font-medium text-careers-blue underline" target="_blank" rel="noopener noreferrer">
                  {view.booked.meet_link}
                </a>
              ) : (
                <span className="text-careers-muted">{s.meetLater}</span>
              )}
            </p>
          )}
          {view.booked.location && (
            <p className="mt-2 text-sm">
              {s.place}: {view.booked.location}
            </p>
          )}
          <p className="mt-3 text-sm text-careers-muted">{s.bookedText}</p>
        </div>
        <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
          {view.can_change && (
            <button type="button" onClick={() => setChanging(true)} className={cn("text-sm font-semibold text-careers-blue underline", careersFocus)}>
              {s.change}
            </button>
          )}
          <NoteForm lang={lang} token={token} sent={view.note_sent} />
        </div>
      </div>
    );

  return (
    <div className="mt-6 space-y-5">
      <div className="rounded-xl bg-white p-5 shadow-sm">
        <p className="font-semibold">{s.hello(view.name)}</p>
        <p className="mt-1 text-careers-ink">{s.intro(view.job_title)}</p>
        {facts}
        {changing && (
          <p className="mt-3 text-sm text-careers-muted">
            {s.changeHint}{" "}
            <button type="button" className="font-semibold text-careers-blue underline" onClick={() => setChanging(false)}>
              {s.cancelChange}
            </button>
          </p>
        )}
      </div>
      <SlotPicker lang={lang} token={token} slots={view.slots || []} onBooked={(v) => (setChanging(false), onChange(v))} onTaken={reload} />
      <NoteForm lang={lang} token={token} sent={view.note_sent} />
    </div>
  );
}

function SlotPicker({ lang, token, slots, onBooked, onTaken }: { lang: Lang; token: string; slots: number[]; onBooked: (v: View) => void; onTaken: () => void }) {
  const s = TEXT[lang];
  const days = useMemo(() => {
    const m = new Map<string, number[]>();
    for (const t of slots) m.set(dayKey(t), [...(m.get(dayKey(t)) || []), t]);
    return [...m.entries()];
  }, [slots]);
  const [day, setDay] = useState(days[0]?.[0] || "");
  const [pick, setPick] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!days.length) return <p className="rounded-xl bg-white p-5 text-careers-ink shadow-sm">{s.noSlots}</p>;
  const times = days.find(([d]) => d === day)?.[1] || days[0][1];

  const book = async () => {
    if (pick === null) return;
    setBusy(true);
    setError(null);
    try {
      onBooked(await api<View>(`/api/public/booking/${encodeURIComponent(token)}/book`, { method: "POST", json: { start_at: pick } }));
    } catch (e) {
      const x = e as ApiError;
      setError(x.code === "SLOT_TAKEN" ? s.taken : s.error);
      if (x.code === "SLOT_TAKEN") {
        setPick(null);
        onTaken();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 rounded-xl bg-white p-5 shadow-sm">
      <div>
        <p className="mb-2 text-sm font-semibold">{s.pickDay}</p>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {days.map(([d, list]) => (
            <button
              key={d}
              type="button"
              onClick={() => (setDay(d), setPick(null))}
              aria-pressed={d === day}
              className={cn(
                "min-h-11 shrink-0 rounded-full border px-4 text-sm font-semibold",
                d === day ? "border-careers-navy bg-careers-navy text-white" : "border-careers-line hover:bg-careers-ice",
                careersFocus,
              )}
            >
              {dayLabel(lang, list[0])}
            </button>
          ))}
        </div>
      </div>
      <div>
        <p className="mb-2 text-sm font-semibold">{s.pickTime}</p>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {times.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setPick(t)}
              aria-pressed={pick === t}
              className={cn(
                "min-h-11 rounded-lg border text-sm font-semibold",
                pick === t ? "border-careers-blue bg-careers-ice text-careers-blue" : "border-careers-line hover:bg-careers-ice",
                careersFocus,
              )}
            >
              {timeLabel(lang, t)}
            </button>
          ))}
        </div>
      </div>
      {error && <p className="text-sm font-medium text-red-700">{error}</p>}
      <button type="button" disabled={pick === null || busy} onClick={book} className={cn(careersPrimary, "w-full disabled:opacity-50")}>
        {busy ? s.booking : pick === null ? s.pickTime : s.confirm(fullLabel(lang, pick))}
      </button>
    </div>
  );
}

function NoteForm({ lang, token, sent }: { lang: Lang; token: string; sent: boolean }) {
  const s = TEXT[lang];
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [done, setDone] = useState(sent);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (done) return <p className="text-sm text-careers-muted">{s.noteSent}</p>;
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className={cn("text-sm font-semibold text-careers-blue underline", careersFocus)}>
        {s.noneWork}
      </button>
    );
  return (
    <form
      className="w-full space-y-2 rounded-xl bg-white p-5 shadow-sm"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await api(`/api/public/booking/${encodeURIComponent(token)}/note`, { method: "POST", json: { note } });
          setDone(true);
        } catch {
          setError(s.error);
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="block text-sm font-semibold" htmlFor="booking-note">
        {s.noteLabel}
      </label>
      <textarea
        id="booking-note"
        rows={3}
        maxLength={1000}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder={s.notePlaceholder}
        className="w-full rounded-lg border border-careers-line p-3 text-sm"
      />
      {error && <p className="text-sm text-red-700">{error}</p>}
      <button type="submit" disabled={busy || note.trim().length < 2} className={cn(careersPrimary, "disabled:opacity-50")}>
        {s.sendNote}
      </button>
    </form>
  );
}
