// Careers home page copy. This is example text: replace it with your own story, in both languages.
// Every name below comes from shared/brand.ts. Sections with empty content are hidden on the page:
// macbook.title "" hides the perk highlight, voices [] hides team quotes, instagram.accounts [] and
// INSTAGRAM_POSTS [] hide the Instagram section, an empty PHOTOS.gallery hides the photo wall.
// While HOME_EN_APPROVED is false, /en shows the Chinese copy with a note (preview English with /en?draft=1).

import { BRAND } from "../../shared/brand";

export const HOME_EN_APPROVED = true;

export interface HomeCopy {
  hero: { titleStart: string; highlight: string; subtitle: string; cta: string; ctaNone: string; secondary: string; caption: string };
  pillars: { title: string; text: string }[];
  jobs: { title: string; text: string };
  culture: {
    eyebrow: string;
    title: string;
    intro: string[];
    hiring: { highlight: string; title: string; text: string[] }; // highlight: a big number or word above the title, e.g. "3" for 3 interview rounds ("" hides it)
    ideal: {
      title: string;
      intro: string;
      relax: { title: string; items: string[] };
      push: { title: string; items: string[] };
    };
  };
  why: { eyebrow: string; title: string; items: { title: string; points: string[] }[] };
  macbook: { eyebrow: string; title: string; text: string; tools: string };
  values: { eyebrow: string; title: string; intro: string; items: { title: string; text: string }[]; why: { title: string; text: string } };
  gallery: { eyebrow: string; title: string; text: string };
  video: { eyebrow: string; title: string; text: string };
  instagram: { eyebrow: string; title: string; text: string; follow: string; accounts: { handle: string; name: string; text: string }[] };
  voicesTitle: string;
  voices: { name: string; role: string; title: string; quote: string }[];
  pool: { title: string; paragraphs: string[]; cta: string };
  finalCta: { title: string; text: string };
  nav: { culture: string; why: string; life: string };
}

export const HOME: Record<"zh" | "en", HomeCopy> = {
  zh: {
    hero: {
      titleStart: `加入 ${BRAND.shortName}，`,
      highlight: "一起把事情做好",
      subtitle: "我们在找愿意学习、愿意负责的伙伴。这里写一两句你们公司是做什么的、想成为什么样的团队。",
      cta: "查看开放岗位",
      ctaNone: "先提交简历到人才库",
      secondary: "没有合适岗位？自荐加入",
      caption: `${BRAND.shortName} 的日常`,
    },
    pillars: [
      { title: "做有意义的事", text: "写一句你们的工作为客户带来什么。" },
      { title: "一直学习", text: "写一句公司怎么帮同事进步，例如培训和课程。" },
      { title: "看得到成长", text: "写一句同事在这里的成长路线。" },
    ],
    jobs: {
      title: "目前开放的岗位",
      text: "下面是现在正在招聘的岗位。点进去看详细内容，再在线申请。",
    },
    culture: {
      eyebrow: "我们的环境",
      title: "好的团队，让每个人都做得更好",
      intro: ["用两三句介绍你们的工作环境和团队文化。", "例如：团队有多大、大家怎么合作、你们重视什么。"],
      hiring: {
        highlight: "",
        title: "我们怎么招人",
        text: ["说明你们的面试流程，例如有几轮、每一轮看什么。", "让候选人知道接下来会发生什么，会让他们更安心。"],
      },
      ideal: {
        title: "在这里工作是什么感觉？",
        intro: "写一句话总结你们的工作方式。",
        relax: { title: "平时", items: ["例如：可以弹性上班。", "例如：每个季度有 team building。"] },
        push: { title: "忙的时候", items: ["例如：每个月有清楚的目标。", "例如：表现好，薪水和职位跟着升。"] },
      },
    },
    why: {
      eyebrow: `为什么加入 ${BRAND.shortName}`,
      title: `为什么加入 ${BRAND.name}`,
      items: [
        { title: "培训和成长", points: ["写你们提供的培训、课程或导师制度。"] },
        { title: "工作方式", points: ["写上班时间、远程工作或弹性安排。"] },
        { title: "福利", points: ["写实际的福利，例如医疗、假期、午餐、器材。"] },
      ],
    },
    macbook: { eyebrow: "", title: "", text: "", tools: "" },
    values: {
      eyebrow: "我们在找这样的人",
      title: "我们的价值观",
      intro: "认同这些价值观的人，在这里会做得开心。",
      items: [
        { title: "负责", text: "说到做到，对结果负责。" },
        { title: "学习", text: "保持好奇，愿意学新东西。" },
        { title: "合作", text: "乐意帮同事，一起把事情做好。" },
      ],
      why: { title: "这些价值观为什么重要？", text: "用一两句说明你们为什么看重这些价值观。" },
    },
    gallery: { eyebrow: `${BRAND.shortName} 日常`, title: "我们平常的样子", text: "放几张团队工作和活动的照片。" },
    video: { eyebrow: "影片", title: "看看我们的故事", text: "" },
    instagram: { eyebrow: "Instagram", title: "在 Instagram 更认识我们", text: "", follow: "去看看", accounts: [] },
    voicesTitle: "听听我们的同事怎么说",
    voices: [],
    pool: {
      title: "没有合适的岗位，也欢迎先提交简历",
      paragraphs: ["有新岗位开放时，我们会先从人才库里找合适的人。", "先提交简历，就不会错过机会。"],
      cta: "自荐加入人才库",
    },
    finalCta: { title: "想跟我们一起工作吗？", text: "看看我们开放的岗位，或者先把简历放进人才库。" },
    nav: { culture: "我们的环境", why: "为什么加入", life: `${BRAND.shortName} 日常` },
  },
  en: {
    hero: {
      titleStart: `Join ${BRAND.shortName}. `,
      highlight: "Do great work together",
      subtitle: "We're looking for people who like to learn and take ownership. Add a line or two about what your company does and the team you want to build.",
      cta: "See open positions",
      ctaNone: "Join our talent pool",
      secondary: "No role that fits? Join our talent pool",
      caption: `A day at ${BRAND.shortName}`,
    },
    pillars: [
      { title: "Meaningful work", text: "One line on what your work does for customers." },
      { title: "Always learning", text: "One line on how you help people improve, such as training and courses." },
      { title: "Visible growth", text: "One line on how people grow here." },
    ],
    jobs: { title: "Open positions", text: "These are the roles we're hiring for now. Open one to read more and apply online." },
    culture: {
      eyebrow: "Our environment",
      title: "A good team makes everyone better",
      intro: ["Two or three sentences about your workplace and culture.", "For example: team size, how people work together, what you value."],
      hiring: {
        highlight: "",
        title: "How we hire",
        text: ["Explain your interview process: how many rounds, and what each round looks at.", "Candidates feel more at ease when they know what happens next."],
      },
      ideal: {
        title: "What is it like to work here?",
        intro: "One sentence that sums up how you work.",
        relax: { title: "Day to day", items: ["For example: flexible hours.", "For example: a team outing every quarter."] },
        push: { title: "When it's busy", items: ["For example: clear monthly goals.", "For example: pay and title rise with results."] },
      },
    },
    why: {
      eyebrow: `Why ${BRAND.shortName}`,
      title: `Why join ${BRAND.name}`,
      items: [
        { title: "Training and growth", points: ["Describe your training, courses or mentoring."] },
        { title: "How we work", points: ["Describe working hours, remote work or flexible arrangements."] },
        { title: "Benefits", points: ["List real benefits, such as medical cover, leave, lunches or equipment."] },
      ],
    },
    macbook: { eyebrow: "", title: "", text: "", tools: "" },
    values: {
      eyebrow: "Who we're looking for",
      title: "Our values",
      intro: "People who share these values enjoy working here.",
      items: [
        { title: "Ownership", text: "Do what you say, and own the result." },
        { title: "Learning", text: "Stay curious and keep learning." },
        { title: "Teamwork", text: "Help each other get things done." },
      ],
      why: { title: "Why these values matter", text: "A sentence or two on why you care about them." },
    },
    gallery: { eyebrow: `Life at ${BRAND.shortName}`, title: "A normal day with us", text: "Add a few photos of the team at work and at events." },
    video: { eyebrow: "Video", title: "Watch our story", text: "" },
    instagram: { eyebrow: "Instagram", title: "Get to know us on Instagram", text: "", follow: "Have a look", accounts: [] },
    voicesTitle: "What our team says",
    voices: [],
    pool: {
      title: "No role that fits? Send us your resume anyway",
      paragraphs: ["When a new role opens, we look in the talent pool first.", "Send your resume now so you don't miss it."],
      cta: "Join our talent pool",
    },
    finalCta: { title: "Want to work with us?", text: "See our open positions, or add your resume to the talent pool." },
    nav: { culture: "Our environment", why: `Why ${BRAND.shortName}`, life: `Life at ${BRAND.shortName}` },
  },
};

export interface Photo {
  src: string;
  width: number;
  height: number;
  alt: { zh: string; en: string };
}

// Home page photos (files go in public/photos). Every slot is optional: leave it null / [] and that photo
// area is hidden. Example: hero: { src: "/photos/team.jpg", width: 1500, height: 1000, alt: { zh: "…", en: "…" } }.
export const PHOTOS: {
  hero: Photo | null; // big tilted photo next to the main title
  culture: Photo[]; // up to 2 photos beside the "how we hire" card
  ideal: Photo | null; // next to the "day to day / when it's busy" columns
  why: Photo[]; // up to 2 photos after the "why join" cards
  macbook: Photo | null; // perk highlight (shows a laptop icon when empty)
  values: Photo | null; // beside the values
  gallery: Photo[]; // photo wall; the whole section is hidden when empty
} = {
  hero: null,
  culture: [],
  ideal: null,
  why: [],
  macbook: null,
  values: null,
  gallery: [],
};

// Optional company video. Put a YouTube video id here (e.g. "dQw4w9WgXcQ") to show it on the page.
export const VIDEO: { youtubeId: string; title: { zh: string; en: string } } | null = null;

// Instagram posts shown on the careers page: the id is the part after /reel/ or /p/ in the post link.
export const INSTAGRAM_POSTS: { kind: "reel" | "p"; id: string }[] = [];
