import { BRAND, TZ_LABEL_EN, TZ_LABEL_ZH } from "./brand";
// automatic candidate emails. Defaults in Chinese and English; Admin can edit them in Settings.
// Fields in {braces} are filled in when the email is sent.

export type EmailKind = "received" | "booking_link" | "interview_invite" | "interview_reschedule" | "interview_cancel" | "reminder" | "rejection";

export const EMAIL_KINDS: EmailKind[] = ["received", "booking_link", "interview_invite", "interview_reschedule", "interview_cancel", "reminder", "rejection"];

/** Settings switches: the three Interview emails share one switch. */
export type EmailSwitch = "received" | "interview" | "reminder" | "rejection";
export const EMAIL_SWITCHES: EmailSwitch[] = ["received", "interview", "reminder", "rejection"];
export const SWITCH_OF: Record<EmailKind, EmailSwitch> = {
  received: "received",
  // Sent only when HR ticks "Email the link" (no switch needed).
  booking_link: "interview",
  interview_invite: "interview",
  interview_reschedule: "interview",
  interview_cancel: "interview",
  reminder: "reminder",
  rejection: "rejection",
};
export const SWITCH_LABELS: Record<EmailSwitch, { label: string; hint: string }> = {
  received: { label: "Application received", hint: "Right after a candidate applies." },
  interview: { label: "Interview booked / changed / cancelled", hint: "When HR schedules, reschedules or cancels an Interview." },
  reminder: { label: "Interview reminder", hint: "24 hours and 2 hours before the Interview." },
  rejection: { label: "Not selected (after an Interview)", hint: "Never automatic: HR presses “Send not-selected message” on the applicant page. Only for candidates who had an Interview." },
};
export const EMAIL_LABELS: Record<EmailKind, string> = {
  received: "Application received",
  booking_link: "Pick an Interview time (link)",
  interview_invite: "Interview booked",
  interview_reschedule: "Interview changed",
  interview_cancel: "Interview cancelled",
  reminder: "Interview reminder",
  rejection: "Not selected",
};

export const EMAIL_VARIABLES = ["candidate_name", "job_title", "date_time", "duration", "format", "location_label", "location", "booking_link", "link_expires", "recording_note", "whatsapp_number"] as const;

/** Filled into {recording_note} when an online Interview will be recorded (F1). */
export const RECORDING_NOTE: Record<"en" | "zh", string> = {
  en: "We may record this interview so that our interviewers have an accurate record, and an AI service makes a transcript and summary for them. If you do not agree to the recording, reply to tell us before the interview: we will interview you without recording.",
  zh: "这场面试可能会录音，让面试官有准确的记录，并由 AI 服务整理逐字稿和摘要给面试官参考。如果你不同意录音，请在面试前回复告诉我们，我们会照常面试但不录。",
};

export interface EmailTemplate {
  subject: string;
  body: string;
}

export const DEFAULT_EMAILS: Record<"en" | "zh", Record<EmailKind, EmailTemplate>> = {
  en: {
    received: {
      subject: "We received your application – {job_title}",
      body: `Hi {candidate_name},

Thank you for taking the time to apply for the {job_title} position at ${BRAND.name}. We have received your application.

Our team reads every application carefully. If your background fits the role, we'd love to invite you to an interview and will contact you to arrange the next step, online or in person.

As we have received many applications recently, we can only contact applicants invited to interview. Thank you for your understanding.

Best regards,
${BRAND.name} HR`,
    },
    booking_link: {
      subject: "Choose your interview time – {job_title}",
      body: `Hi {candidate_name},

Thank you for your interest in the {job_title} position. We'd like to invite you to an interview.

Please choose a time that suits you here:
{booking_link}

Duration: {duration} minutes
Format: {format}

The link works until {link_expires}. If none of the times work for you, you can tell us on the same page.

Best regards,
${BRAND.name} HR`,
    },
    interview_invite: {
      subject: "Interview for {job_title} – {date_time}",
      body: `Hi {candidate_name},

We'd like to invite you to an interview for the {job_title} position.

Date & time: {date_time} (${TZ_LABEL_EN})
Duration: {duration} minutes
Format: {format}
{location_label}: {location}

We are also sending this on WhatsApp ({whatsapp_number}). Please tap “I'll be there” there to confirm; if the time does not work, tap “Change the time” or message us on WhatsApp.

Best regards,
${BRAND.name} HR`,
    },
    interview_reschedule: {
      subject: "New interview time – {job_title}",
      body: `Hi {candidate_name},

Your interview for the {job_title} position has a new time.

New date & time: {date_time} (${TZ_LABEL_EN})
Duration: {duration} minutes
Format: {format}
{location_label}: {location}

Please tap “I'll be there” on WhatsApp ({whatsapp_number}) to confirm. Thank you!

Best regards,
${BRAND.name} HR`,
    },
    interview_cancel: {
      subject: "Interview cancelled – {job_title}",
      body: `Hi {candidate_name},

We're sorry, but your interview for the {job_title} position on {date_time} (${BRAND.timeZoneLabel.en}) has been cancelled. We will contact you if we can arrange a new time.

Best regards,
${BRAND.name} HR`,
    },
    reminder: {
      subject: "Reminder: your interview – {job_title}",
      body: `Hi {candidate_name},

A reminder of your interview with ${BRAND.name} for the {job_title} position.

Date & time: {date_time} (${TZ_LABEL_EN})
Format: {format}
{location_label}: {location}

See you then!

Best regards,
${BRAND.name} HR`,
    },
    rejection: {
      subject: "Your application for {job_title}",
      body: `Hi {candidate_name},

Thank you for your time and for interviewing with us for the {job_title} position.

After careful thought, we have decided not to move forward with your application this time. This was not an easy decision. We will keep your details and may contact you if a suitable role opens.

We wish you all the best.

Best regards,
${BRAND.name} HR`,
    },
  },
  zh: {
    received: {
      subject: "我们已收到你的申请：{job_title}",
      body: `{candidate_name} 你好，

感谢你抽出时间申请 ${BRAND.name} 的「{job_title}」岗位，我们已经收到你的申请。

我们的团队会仔细阅读每一份申请。如果你的背景适合这个岗位，我们很乐意邀请你来面试，并会联系你安排下一步进行线上/线下面试。

由于近期申请人数较多，我们只能联系获邀面试的申请者，还请见谅。

${BRAND.name} 人事部`,
    },
    booking_link: {
      subject: "请选择面试时间：{job_title}",
      body: `{candidate_name} 你好，

谢谢你申请「{job_title}」这个岗位，我们想邀请你来面试。

请在这里选一个你方便的时间：
{booking_link}

时长：{duration} 分钟
方式：{format}

这个链接在 {link_expires} 之前有效。如果所有时间都不方便，可以在同一个页面告诉我们。

${BRAND.name} 人事部`,
    },
    interview_invite: {
      subject: "面试邀请：{job_title}（{date_time}）",
      body: `{candidate_name} 你好，

想邀请你来面试「{job_title}」这个岗位：

时间：{date_time}（${TZ_LABEL_ZH}）
时长：{duration} 分钟
方式：{format}
{location_label}：{location}

我们也会在 WhatsApp（{whatsapp_number}）发这个通知，请在那里按「确认出席」确认；如果时间不方便，按「我要改时间」，或直接在 WhatsApp 告诉我们。

${BRAND.name} 人事部`,
    },
    interview_reschedule: {
      subject: "面试时间更改：{job_title}",
      body: `{candidate_name} 你好，

「{job_title}」的面试时间改了：

新时间：{date_time}（${TZ_LABEL_ZH}）
时长：{duration} 分钟
方式：{format}
{location_label}：{location}

请在 WhatsApp（{whatsapp_number}）按「确认出席」确认，谢谢！

${BRAND.name} 人事部`,
    },
    interview_cancel: {
      subject: "面试取消：{job_title}",
      body: `{candidate_name} 你好，

很抱歉，原定 {date_time}（${TZ_LABEL_ZH}）「{job_title}」的面试取消了。如果可以安排新的时间，我们会再联系你。

${BRAND.name} 人事部`,
    },
    reminder: {
      subject: "提醒：面试「{job_title}」",
      body: `{candidate_name} 你好，

提醒你 ${BRAND.name}「{job_title}」的面试：

时间：{date_time}（${TZ_LABEL_ZH}）
方式：{format}
{location_label}：{location}

到时见！

${BRAND.name} 人事部`,
    },
    rejection: {
      subject: "关于你申请的「{job_title}」",
      body: `{candidate_name} 你好，

谢谢你抽时间来面试「{job_title}」这个岗位。

经过仔细考虑，这一次我们决定不继续你的申请。这个决定并不容易。我们会保留你的资料，以后有适合的岗位会再联系你。

祝你一切顺利。

${BRAND.name} 人事部`,
    },
  },
};

/** Added to the end of every email. */
export const EMAIL_FOOTER: Record<"en" | "zh", string> = {
  en: `\n\n—\nThis email was sent by ${BRAND.name}'s recruitment system. To stop receiving these emails, reply and let us know.`,
  zh: `\n\n—\n这封邮件由 ${BRAND.name} 招聘系统发出。如果不想再收到这类邮件，请直接回复告诉我们。`,
};
