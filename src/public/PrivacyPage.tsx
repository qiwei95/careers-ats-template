import { useEffect } from "react";
import type { Lang } from "../../shared/jobs";
import { Container, Layout, setTitle } from "./common";
import { t } from "./i18n";
import { BRAND } from "../../shared/brand";

const CONTACT = BRAND.contactEmail;

interface Block {
  id: string;
  title: string;
  paragraphs: string[];
}

const COPY: Record<Lang, { updated: string; intro: string; blocks: Block[]; subject: string }> = {
  en: {
    updated: "Last updated: 14 December 2026",
    intro: `This notice explains how ${BRAND.name} handles the information you submit when you apply for a position or join our talent pool. For questions or requests, email`,
    subject: "Recruitment data request",
    blocks: [
      {
        id: "information",
        title: "Information we use",
        paragraphs: [
          "We collect your name, email address, mobile number, resume (an uploaded file or a Google Drive link), the position you apply for, and any portfolio (an uploaded file or a link), note or areas of interest you choose to provide. The form also asks for your age range, the area you live in, your current work status, when you can start, your expected pay (optional), your answers to role-specific questions, why you want to join and how you heard about us; internship applications also ask for your school, course and internship dates. If you arrive from one of our ads, we record which ad it was (see “Measuring our job ads” below). We also keep your consent choices, your application progress, notes written by our recruitment team (including phone screening notes), interview arrangements and interview feedback.",
          "We use this information only to review applications, contact candidates, arrange interviews and keep recruitment records, and to measure our job ads as described below.",
        ],
      },
      {
        id: "review",
        title: "How we review applications",
        paragraphs: [
          "Our recruitment team reads each application and resume. Hiring decisions are made by people.",
          "When our team asks for it, we use an AI service (OpenAI models, used directly or through OpenRouter) to prepare a short summary of your resume and form answers. Each point in the summary is shown with the original text. We try to remove your email address, phone number and IC number before the text is sent; other details in your resume, such as your name, are sent as written. The AI does not score, rank or reject candidates. These services may process the text outside Malaysia. The summary and the text read from your resume are kept with your application and deleted with it. If you prefer that we do not use AI on your application, email us and we will not.",
          "If you join our talent pool, our team may consider you for positions that open later. If you apply for one position, our team may also suggest moving your application to another open position that suits you better.",
          "If you share a Google Drive link, our team opens it to read your resume or portfolio. We do not copy the file. You control the link; if you turn off sharing, we can no longer open it.",
        ],
      },
      {
        id: "contact",
        title: "How we contact you",
        paragraphs: [
          "When you apply, you agree that members of our recruitment team may contact you on WhatsApp about your application and interview arrangements. Messages are sent by our team members from their own WhatsApp accounts, in the language you used to apply. We contact shortlisted candidates about the next steps.",
          `We may also email you from ${BRAND.contactEmail}, in the language you used to apply: to confirm that we received your application, to send interview details and reminders, and, if you attended an interview but were not selected, to let you know. Our recruitment team and the hiring manager for the position may receive copies of these emails. These emails are sent through our Google Workspace account.`,
          "You can ask us to stop contacting you on WhatsApp or by email at any time by replying to our message or emailing the address above.",
          "For interviews, we use Google Calendar to schedule our interviewers and, for online interviews, Google Meet. The calendar event includes your name and the position so that our interviewers can prepare. You will receive your own Google Calendar invitation with the interview time, format and meeting link or address; it does not show our interviewers' details.",
          "We may send you a private link to choose an interview time yourself. The page shows only the times when our interviewers are free (we check their Google Calendars for busy times, not the content of their events). Please do not share the link: anyone with it can see and change your interview time.",
          "Interviews may be recorded so that our interviewers have an accurate record. We ask you first, and if you do not agree we interview you without recording. A recording is kept either in our Google Workspace account (Google Meet) or in our hiring system (an audio recording made by the interviewer), and an AI service (Google Gemini) makes a transcript and a short summary of it for our interviewers. The transcript, the summary and recordings kept in our hiring system are kept with your application and deleted with it. A Google Meet recording stays in our Google Workspace account until you ask us to delete it, or until we delete it when we delete your application.",
        ],
      },
      {
        id: "ads",
        title: "Measuring our job ads",
        paragraphs: [
          "Our careers pages use the Meta Pixel, a tool from Meta Platforms (Facebook and Instagram), to measure which of our job ads bring applications and to show our ads to people more likely to be interested. When you visit these pages, your browser sends Meta the pages you view and sets Meta cookies. When you submit an application, we also tell Meta that an application was made, with your email address and mobile number in hashed (scrambled) form so that Meta can match it to its own users. We do not send your resume, answers or any other part of your application. Meta's use of this information is covered by Meta's own privacy policy.",
          "If your browser sends a Global Privacy Control signal, we do not load the Meta Pixel and do not send anything to Meta. You can also use your Facebook or Instagram ad settings to limit ads based on activity from other websites.",
        ],
      },
      {
        id: "storage",
        title: "Storage and retention",
        paragraphs: [
          "Applications and uploaded resumes and portfolios are stored privately with Cloudflare. Only authorised members of our recruitment team can access them; interviewers can only see the candidates assigned to them.",
          "We keep your application, including talent pool submissions, until it is deleted by an administrator, including when you ask us to delete it. Daily database backups are kept for 30 days, so deleted information may remain in those backups until they expire.",
        ],
      },
      {
        id: "rights",
        title: "Access, correction and deletion",
        paragraphs: [
          "To request access to, correction of or deletion of your recruitment information, email us with the subject “Recruitment data request”. Include the email address you used to apply and the position, if known. Please do not send identity documents with your first message. We may ask for information needed to confirm that the request is from you.",
          "You can also contact the same address to withdraw your application.",
        ],
      },
    ],
  },
  zh: {
    updated: "最后更新：2026 年 12 月 14 日",
    intro: `这份声明说明你申请 ${BRAND.name} 的岗位、或自荐加入人才库时，我们怎么处理你提交的资料。有问题或要提出请求，请 Email 到`,
    subject: "招聘资料请求",
    blocks: [
      {
        id: "information",
        title: "我们使用哪些资料",
        paragraphs: [
          "我们会收集你的姓名、Email、手机号码、简历（上传的文件或 Google Drive 链接）、申请的岗位，以及你自己选择提供的作品集（上传的文件或链接）、留言或感兴趣的方向。申请表也会问你的年龄范围、住的地区、目前工作状态、最快几时可以上班、期望薪水（选填）、岗位相关问题的回答、为什么想加入，以及你怎么知道我们；实习申请还会问学校、科系和实习日期。如果你是点我们的广告进来的，我们会记录是哪一支广告（见下面「衡量招聘广告」）。我们也会保存你的同意选项、申请进度、招聘团队写的备注（包括电话初筛记录）、面试安排和面试反馈。",
          "这些资料只用来审阅申请、联系候选人、安排面试和保存招聘记录，以及按下面说明衡量招聘广告。",
        ],
      },
      {
        id: "review",
        title: "我们怎么审阅申请",
        paragraphs: [
          "招聘团队会看每一份申请和简历，录取与否由人来决定。",
          "团队需要时，会用 AI 服务（OpenAI 的模型，直接使用或通过 OpenRouter）把你的简历和表格答案整理成简短重点，每一点都附上原文。送出之前，我们会尽量删掉你的 Email、电话号码和身份证号码；简历里的其他资料（例如名字）会照原样送出。AI 不会给候选人打分、排名或淘汰。这些服务可能在马来西亚以外的地方处理资料。摘要和从简历读出的文字会跟你的申请一起保存，申请删除时一起删除。如果你不希望我们用 AI 处理你的申请，请 Email 告诉我们，我们就不会用。",
          "如果你加入人才库，之后有岗位开放时团队可能会考虑你。如果你申请某个岗位，团队也可能建议把你的申请转到另一个更适合你的开放岗位。",
          "如果你提供 Google Drive 链接，团队会打开链接看你的简历或作品集，我们不会复制文件。链接由你控制；你关闭分享后，我们就打不开了。",
        ],
      },
      {
        id: "contact",
        title: "我们怎么联系你",
        paragraphs: [
          "提交申请时，你同意招聘团队用 WhatsApp 联系你，讨论申请和面试安排。消息由团队成员用他们自己的 WhatsApp 发出，语言跟你申请时用的语言一样。进入 Shortlist 的候选人，我们会联系安排下一步。",
          `我们也可能从 ${BRAND.contactEmail} 发 Email 给你（用你申请时的语言）：确认收到你的申请、发面试资料和提醒；如果你参加了面试但没有被录取，也会通知你。招聘团队和该岗位的负责主管可能会收到这些 Email 的副本。这些 Email 通过我们的 Google Workspace 账号发出。`,
          "你随时可以回复我们的消息，或 Email 到上面的地址，要求我们停止用 WhatsApp 或 Email 联系你。",
          "安排面试时，我们用 Google Calendar 安排面试官的时间；线上面试会用 Google Meet。日历活动里会有你的名字和岗位，方便面试官准备。你会收到自己的 Google Calendar 面试邀请，里面有面试时间、方式和会议链接或地点，不会显示面试官的资料。",
          "我们也可能发一个私人链接给你，让你自己选面试时间。页面只显示面试官有空的时间（我们只看他们的 Google Calendar 忙或不忙，不看活动内容）。请不要把链接转给别人：拿到链接的人可以看到和更改你的面试时间。",
          "面试可能会录音或录影，让面试官有准确的记录。我们会先问你；如果你不同意，我们会照常面试但不录。录音或录影存放在我们的 Google Workspace 账号（Google Meet），或我们的招聘系统（面试官录的音档），并由 AI 服务（Google Gemini）整理成逐字稿和简短摘要，给面试官参考。逐字稿、摘要和存在招聘系统的录音跟你的申请一起保存，申请删除时一起删除。Google Meet 的录影留在我们的 Google Workspace 账号，直到你要求删除，或我们删除你的申请时一并删除。",
        ],
      },
      {
        id: "ads",
        title: "衡量招聘广告",
        paragraphs: [
          "我们的招聘网页使用 Meta Pixel（Meta Platforms，也就是 Facebook 和 Instagram 的工具），用来衡量哪些招聘广告带来申请，并把广告给更可能有兴趣的人看。你浏览这些网页时，浏览器会把你看的页面发给 Meta，并设置 Meta 的 cookie。你提交申请时，我们也会告诉 Meta 有一份申请，并附上你的 Email 和手机号码的加密（哈希）形式，让 Meta 对应到它自己的用户。我们不会发送你的简历、回答或申请里的其他内容。Meta 怎么使用这些资料，由 Meta 自己的隐私政策规定。",
          "如果你的浏览器发出 Global Privacy Control（全局隐私控制）信号，我们不会载入 Meta Pixel，也不会发送任何资料给 Meta。你也可以在 Facebook 或 Instagram 的广告设置里，限制根据其他网站活动投放的广告。",
        ],
      },
      {
        id: "storage",
        title: "资料存放和保留",
        paragraphs: [
          "申请资料和上传的简历、作品集私密存放在 Cloudflare。只有获得授权的招聘团队成员能看；面试官只能看到分配给他们的候选人。",
          "你的申请（包括人才库的资料）会一直保留，直到管理员删除，包括你要求我们删除的时候。数据库每天备份，备份保留 30 天，所以删除后的资料可能还会留在备份里，直到备份过期。",
        ],
      },
      {
        id: "rights",
        title: "查看、更正和删除",
        paragraphs: [
          "如果要查看、更正或删除你的招聘资料，请 Email 给我们，标题写「招聘资料请求」，并写上你申请时用的 Email 和岗位（如果记得）。第一封信请不要附上身份证件。我们可能会请你提供一些资料，确认请求是你本人提出的。",
          "如果要撤回申请，也可以联系同一个地址。",
        ],
      },
    ],
  },
};

export function PrivacyPage({ lang, rest }: { lang: Lang; rest: string }) {
  const s = t(lang);
  const c = COPY[lang];
  useEffect(() => setTitle(s.privacy.title, lang), [lang, s.privacy.title]);
  return (
    <Layout lang={lang} rest={rest}>
      <Container className="max-w-3xl py-10 sm:py-14">
        <h1 className="text-3xl font-bold tracking-tight">{s.privacy.title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{c.updated}</p>
        <p className="mt-6 leading-relaxed">
          {c.intro}{" "}
          <a className="font-medium text-brand underline" href={`mailto:${CONTACT}?subject=${encodeURIComponent(c.subject)}`}>
            {CONTACT}
          </a>
          {lang === "zh" ? "。" : "."}
        </p>
        <nav aria-label={s.privacy.title} className="mt-6 flex flex-wrap gap-2 text-sm">
          {c.blocks.map((b) => (
            <a key={b.id} href={`#${b.id}`} className="rounded-full border px-3 py-1 hover:bg-muted">
              {b.title}
            </a>
          ))}
        </nav>
        <div className="mt-8 space-y-10">
          {c.blocks.map((b) => (
            <section key={b.id} id={b.id} className="scroll-mt-24 space-y-3">
              <h2 className="text-xl font-semibold">{b.title}</h2>
              {b.paragraphs.map((p, i) => (
                <p key={i} className="leading-relaxed text-foreground/85">
                  {p}
                </p>
              ))}
            </section>
          ))}
        </div>
      </Container>
    </Layout>
  );
}
