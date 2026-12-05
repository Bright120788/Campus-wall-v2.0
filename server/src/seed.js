import { config } from './config.js';
import { hashPassword, verifyPassword } from './password.js';
import { avatarSeedFor, excerptMarkdown, nowIso } from './utils.js';

const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60 * 1000).toISOString();

// Fictional local fixtures. Never use an actual student register in this file.
const STUDENTS = [
  ['DEMO0000', '演示管理员'],
  ['DEMO0001', '演示学生甲'],
  ['DEMO0002', '演示学生乙'],
  ['DEMO0003', '演示学生丙'],
  ['DEMO0004', '演示学生丁'],
  ['DEMO0005', '演示学生戊'],
  ['DEMO0006', '演示学生己'],
  ['DEMO0007', '演示学生庚'],
  ['DEMO0008', '演示学生辛'],
  ['DEMO0009', '演示学生壬'],
  ['DEMO0010', '演示学生癸'],
  ['DEMO0011', '演示学生子'],
];

const DEMO_USERS = [
  {
    key: 'admin',
    studentId: 'DEMO0000',
    realName: '演示管理员',
    nickname: 'admin',
    password: 'password',
    email: null,
    role: 'admin',
  },
  {
    key: 'linwan',
    studentId: 'DEMO0001',
    realName: '演示学生甲',
    nickname: '林间晚风',
    password: 'campus123',
    email: 'linwan@example.com',
  },
  {
    key: 'physics',
    studentId: 'DEMO0002',
    realName: '演示学生乙',
    nickname: '物理不及格',
    password: 'campus123',
  },
  {
    key: 'orange',
    studentId: 'DEMO0003',
    realName: '演示学生丙',
    nickname: '橘子汽水',
    password: 'campus123',
  },
  {
    key: 'north40',
    studentId: 'DEMO0004',
    realName: '演示学生丁',
    nickname: '北纬四十度',
    password: 'campus123',
  },
  {
    key: 'shop',
    studentId: 'DEMO0005',
    realName: '演示学生戊',
    nickname: '小卖部常客',
    password: 'campus123',
  },
  {
    key: 'observer',
    studentId: 'DEMO0006',
    realName: '演示学生己',
    nickname: '十一号观察员',
    password: 'campus123',
  },
];

const DEMO_POSTS = [
  {
    key: 'lunch',
    author: 'linwan',
    title: '在十一，如何优雅地吃完一顿午饭？',
    visibility: 'public',
    age: 130,
    tags: ['校园生活', '食堂'],
    body: String.raw`中午 12:05 的下课铃一响，整栋教学楼会同时开始震动。

这不是地震，是去食堂的人潮。

## 一份不太严谨的错峰指南

- **11:35 前**：三楼自选窗口几乎不用排队，适合第四节没课的人。
- **12:10 — 12:20**：别去一楼。真的，别去。
- **12:35 后**：人流退去，阿姨会多打半勺菜，但选择也少了一半。

> 我的私藏路线：从西侧楼梯下到二层，穿过连廊，再上一层。看起来绕，实际比正门快至少四分钟。

如果你也有自己的"午饭最优解"，评论区交换一下。毕竟在十一，吃饭也是一门需要认真研究的选修课。`,
  },
  {
    key: 'raindrop',
    author: 'physics',
    title: '雨滴为什么不是水滴形？一道容易被直觉骗到的物理题',
    visibility: 'public',
    age: 310,
    tags: ['学术', '物理', '科普'],
    body: String.raw`很多人画雨滴时，会画成上面尖、下面圆的"泪滴形"。

但如果考虑雨滴下落时的空气阻力，事情会变得有趣得多：较大的雨滴底部会被气压压扁，整体更接近**汉堡面包**的形状。

## 一个简化的估算

设雨滴半径为 \(r\)，下落速度为 \(v\)，空气密度为 \(\rho\)，阻力系数为 \(C_d\)。迎风面的动压大约为

$$
p \sim \frac{1}{2}\rho v^2
$$

当动压与表面张力造成的附加压强 \(\Delta p \sim 2\gamma/r\) 同量级时，雨滴开始明显变形：

$$
\frac{1}{2}\rho v^2 \sim \frac{2\gamma}{r}
$$

代入常温水的表面张力 \(\gamma \approx 7.2\times 10^{-2}\ \mathrm{N/m}\)，可以估算出毫米级雨滴的变形尺度。

所以，下次下雨时再看窗外的雨，不妨想想：你看到的可能不是"水滴"，而是一个正在努力保持圆形的、被空气揉扁的小水团。`,
  },
  {
    key: 'track',
    author: 'north40',
    title: '晚自习后的操场，是整座学校最温柔的地方',
    visibility: 'public',
    age: 1490,
    tags: ['随笔', '夜景'],
    body: String.raw`九点四十，铃声把人从题海里捞出来。

操场的灯只开了一半，跑道是暗红色的。有人戴着耳机慢跑，有人三三两两坐在看台上聊天，还有人只是仰着头看天。

我最近很喜欢一个人绕操场走两圈。第一圈用来把今天没做完的事在脑子里排个序，第二圈用来把它们暂时放下。

有一次走到弯道，前面一个男生突然停下来，对着天空"哇"了一声。我抬头，看见一颗很亮的流星刚好划过。

那天晚上我什么都没许愿，但回宿舍的路上，心情意外地好。

如果你也还没走，去操场吹会儿风吧。北京冬天的风很冷，但有时候，人就是需要被冷风吹一吹。`,
  },
  {
    key: 'canteen3',
    author: 'orange',
    title: '食堂三楼新窗口测评：有点东西，但不多',
    visibility: 'public',
    age: 480,
    tags: ['美食', '测评'],
    body: String.raw`听说三楼新开了一个铁板饭窗口，今天中午去试了一下。

## 点了什么

- 黑椒牛肉铁板饭：18 元
- 加一个溏心蛋：2 元
- 排队时间：约 7 分钟

## 优点

1. 现点现做，端出来的时候铁板还在"滋滋"响。
2. 分量对男生来说刚刚好，米饭可以免费加。
3. 黑椒汁不算太咸。

## 缺点

1. 牛肉有点少，数了一下大概七八片。
2. 铁板饭的蔬菜只有洋葱和玉米粒，想要绿叶菜得另外去别的窗口。
3. 12:15 之后排队会明显变长。

**总结：7.5/10。** 值得试一次，但不至于天天吃。`,
  },
  {
    key: 'meteor',
    author: 'observer',
    title: '周五 19:00，操场东侧，双子座流星雨观测搭子招募',
    visibility: 'public',
    age: 190,
    tags: ['天文', '活动'],
    body: String.raw`这周五晚上是双子座流星雨的极大期前后，虽然城市光污染比较严重，但运气好的话，一小时还是能看到几颗。

**集合时间**：周五 19:00
**地点**：操场东侧看台（靠近单杠那边）
**需要带**：厚外套、保温杯、如果有双筒望远镜可以带上

我会带一台 8×42 的双筒，以及一张打印的冬季星空图。手机星图 App 也够用。

几点说明：

- 不收费，也不是社团官方活动，就是几个同学一起看星星。
- 如果当天云量太大，会在评论区说一声取消。
- 操场 21:30 之后人会少一些，但也会更冷，注意保暖。
- **不要使用激光笔照射天空或他人**，这是基本礼仪。

想来的在评论区留个"1"，方便我估计人数。`,
  },
  {
    key: 'library',
    author: 'shop',
    title: '求推荐！有没有人也喜欢在图书馆四楼靠窗的位置自习',
    visibility: 'public',
    age: 42,
    tags: ['学习', '日常'],
    body: String.raw`如题。

四楼靠窗那排位置下午会有阳光，写题写累了抬头能看到操场。唯一的缺点是插座很少，带电脑的话要早点去占座。

想问问大家有没有什么"自习风水宝地"推荐？安静、有插座、最好还能看到一点绿色。

以及，如果有人也固定在那个区域自习，欢迎打个招呼。我们可以互相监督，至少不要一个人偷偷玩手机。`,
  },
  {
    key: 'rules',
    author: 'admin',
    title: '关于校园墙：我们想做一个温柔而有序的地方',
    visibility: 'public',
    age: 2900,
    tags: ['公告', '社区'],
    body: String.raw`欢迎来到十一校园墙。

这里是一个由同学自发维护的小小角落，用来分享校园里的日常、问题、活动和那些不好意思当面说出口的话。

## 我们希望你记得

- **友善**：可以不同意，但不要攻击具体的人。
- **真实**：不造谣、不冒充、不泄露他人的隐私信息。
- **克制**：不发布广告、引流、考试答案或内部管理信息。
- **负责**：你的昵称会出现在每一条内容旁边。

## 关于管理

管理员会在收到举报后进行处理，也可以主动巡查。处理方式包括删除内容或设为仅自己可见；严重或反复违规的账号会被禁言、封禁。

如果你认为自己的学号被他人抢注，可以在注册页使用"不是我注册的？申诉"提交材料。管理员核实后会注销冒用账号，并清除其内容。

免责声明与完整的数据说明见页面底部。谢谢每一个愿意好好说话的人。`,
  },
  {
    key: 'private-note',
    author: 'linwan',
    title: '今天没考好，但决定原谅自己',
    visibility: 'private',
    age: 260,
    tags: ['随笔', '心情'],
    body: String.raw`物理周测比预期低了十几分。

复盘的时候发现，不是不会，是太想一次做对，前面在一道选择题上耗了太久，后面大题来不及写。

有点难过，但不想再把这种情绪带进晚自习了。

写完这张帖子就去吃饭，然后重新整理错题。下一次，先拿能拿的分。

（这条仅自己可见。有些话写下来，就不必再反复想了。）`,
  },
];

const DEMO_COMMENTS = [
  {
    key: 'c1',
    post: 'lunch',
    author: 'physics',
    age: 118,
    body: '补充一条：二楼麻辣香锅窗口，11:35 之前到基本不用排队。阿姨手不抖，记得说少辣。',
  },
  {
    key: 'c2',
    post: 'lunch',
    author: 'linwan',
    parent: 'c1',
    age: 110,
    body: '收到，明天中午就按这个路线走。要是翻车了回来找你（',
  },
  {
    key: 'c3',
    post: 'lunch',
    author: 'orange',
    parent: 'c1',
    age: 96,
    body: '少辣是真的。上次默认辣度，吃完感觉自己在喷火。',
  },
  {
    key: 'c4',
    post: 'raindrop',
    author: 'observer',
    age: 280,
    body: '所以是汉堡形？那为什么照片里看起来还是上圆下扁的？',
  },
  {
    key: 'c5',
    post: 'raindrop',
    author: 'physics',
    parent: 'c4',
    age: 260,
    body: String.raw`严格说是"底部被压扁的椭球"，不同半径的雨滴形状还不一样。小水滴靠表面张力维持接近球形，大水滴才会明显变形。照片里看到的"上面圆下面扁"，很多时候是快门和运动模糊共同造成的。`,
  },
  {
    key: 'c6',
    post: 'track',
    author: 'orange',
    age: 1420,
    body: '操场晚上真的很治愈。有一次考完试去走了三圈，回来发现也没那么难过了。',
  },
  {
    key: 'c7',
    post: 'track',
    author: 'north40',
    parent: 'c6',
    age: 1400,
    body: '对，有些情绪走一走就散了。',
  },
  {
    key: 'c8',
    post: 'meteor',
    author: 'shop',
    age: 170,
    body: '1。没有望远镜，带双眼睛去可以吗？',
  },
  {
    key: 'c9',
    post: 'meteor',
    author: 'observer',
    parent: 'c8',
    age: 160,
    body: '当然可以，肉眼才是看流星的主力设备。记得穿厚一点。',
  },
  {
    key: 'c10',
    post: 'library',
    author: 'linwan',
    age: 35,
    body: '四楼靠窗 +1。不过下午三点之后阳光会晒到屏幕，建议带个帽子（认真）。',
  },
  {
    key: 'c11',
    post: 'canteen3',
    author: 'north40',
    age: 450,
    body: '那个铁板饭的牛肉确实少，但滋啦声值五块钱。',
  },
  {
    key: 'c12',
    post: 'canteen3',
    author: 'orange',
    parent: 'c11',
    age: 440,
    body: '哈哈哈哈哈精准。下次准备试试加双份肉，看看会不会破产。',
  },
];

function insertStudent(db, studentId, name, createdAt) {
  db.prepare(
    'INSERT OR IGNORE INTO students (student_id, name, created_at) VALUES (?, ?, ?)',
  ).run(studentId, name, createdAt);
}

function insertUser(db, user, passwordHash, createdAt) {
  const result = db
    .prepare(
      `INSERT INTO users
        (student_id, real_name, nickname, password_hash, email, email_verified, role, status, avatar_seed, created_at, last_login_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
    )
    .run(
      user.studentId,
      user.realName,
      user.nickname,
      passwordHash,
      user.email || null,
      user.email ? 1 : 0,
      user.role || 'user',
      avatarSeedFor(user.nickname),
      createdAt,
      createdAt,
    );
  return Number(result.lastInsertRowid);
}

function addLog(db, actor, action, targetType, targetId, detail, createdAt) {
  db.prepare(
    `INSERT INTO audit_logs
      (actor_user_id, actor_nickname, actor_real_name, actor_student_id, action, target_type, target_id, detail, ip, user_agent, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    actor.id || null,
    actor.nickname,
    actor.realName,
    actor.studentId,
    action,
    targetType,
    targetId === undefined || targetId === null ? null : String(targetId),
    detail ? JSON.stringify(detail) : null,
    '127.0.0.1',
    'Seed data',
    createdAt,
  );
}

const knownInsecurePasswords = [
  'password', 'campus123', 'change-this-before-first-run',
  '换成一个至少 16 位的强密码',
];

export function validateBootstrapAdmin() {
  if (!config.isProduction) return;
  const { nickname, password, studentId, realName } = config.admin;
  if (!/^[A-Za-z0-9]{4,20}$/.test(studentId) || !realName || realName.length > 40 ||
      nickname.length < 2 || nickname.length > 20 || /[\u0000-\u001f\u007f<>]/.test(nickname) ||
      /[\u0000-\u001f\u007f<>]/.test(realName)) {
    throw new Error('First production start requires valid ADMIN_STUDENT_ID, ADMIN_REAL_NAME and ADMIN_NICKNAME.');
  }
  const lower = password.toLowerCase();
  if (password.length < 16 || password.length > 128 || password !== password.trim() ||
      /[\u0000-\u001f\u007f]/.test(password) || new Set(lower).size < 8 ||
      knownInsecurePasswords.includes(lower) || /^(?:password|change.?me|admin|campus123)/i.test(password) ||
      /(?:12345678|87654321|qwertyuiop|abcdefgh)/i.test(password) ||
      lower.includes(studentId.toLowerCase())) {
    throw new Error('First production start requires a unique, randomly generated ADMIN_PASSWORD (16–128 characters).');
  }
}

export async function checkProductionDatabase(db, { empty = false } = {}) {
  if (!config.isProduction) return;
  if (db.prepare("SELECT 1 FROM app_meta WHERE key = 'seed_version'").get() ||
      db.prepare("SELECT 1 FROM audit_logs WHERE user_agent = 'Seed data' LIMIT 1").get()) {
    throw new Error('Production refuses a demo-seeded database. Keep it offline and migrate reviewed real data into a clean database.');
  }
  if (empty) return;
  // Keep recognizing the numeric fixture IDs generated by older local demos,
  // even if someone removed the marker and changed account names.
  const legacyFixtureIds = ['20100000', '20240012', '20240027', '20240033', '20240008', '20240045', '20240002'];
  const fixtureIds = [...legacyFixtureIds, ...DEMO_USERS.map(({ studentId }) => studentId)];
  const fixtureNicknames = DEMO_USERS.map(({ nickname }) => nickname);
  const candidates = db.prepare(`
    SELECT role, status, password_hash FROM users
    WHERE role = 'admin'
      OR student_id IN (${fixtureIds.map(() => '?').join(', ')})
      OR nickname IN (${fixtureNicknames.map(() => '?').join(', ')})
  `).all(...fixtureIds, ...fixtureNicknames);
  if (!candidates.some(({ role, status }) => role === 'admin' && status === 'active')) {
    throw new Error('Production requires an active administrator on an existing database. Recover it offline before starting.');
  }
  for (const { password_hash: passwordHash } of candidates) {
    for (const insecurePassword of knownInsecurePasswords) {
      if (await verifyPassword(insecurePassword, passwordHash)) {
        throw new Error('Production refused a known seeded/default credential. Rotate it offline and revoke its sessions before starting.');
      }
    }
  }
}

export async function seedDatabase(db, { demo = config.seedDemo } = {}) {
  validateBootstrapAdmin();
  demo = !config.isProduction && demo;
  const createdAt = demo ? minutesAgo(60 * 24 * 30) : nowIso();
  db.exec('BEGIN');
  try {
    insertStudent(db, config.admin.studentId, config.admin.realName, createdAt);
    const adminHash = await hashPassword(config.admin.password);
    const adminId = insertUser(
      db,
      {
        studentId: config.admin.studentId,
        realName: config.admin.realName,
        nickname: config.admin.nickname,
        password: config.admin.password,
        role: 'admin',
      },
      adminHash,
      createdAt,
    );

    if (!demo) {
      db.prepare(
        `INSERT INTO audit_logs
          (actor_user_id, actor_nickname, actor_real_name, actor_student_id, action, detail, ip, user_agent, created_at)
         VALUES (?, ?, ?, ?, 'system.bootstrap', ?, '127.0.0.1', 'System', ?)`,
      ).run(
        adminId,
        config.admin.nickname,
        config.admin.realName,
        config.admin.studentId,
        JSON.stringify({ message: 'Bootstrap administrator created' }),
        nowIso(),
      );
      db.exec('COMMIT');
      return;
    }

    for (const [studentId, name] of STUDENTS) {
      insertStudent(db, studentId, name, createdAt);
    }

    const userIds = { admin: adminId };
    const userRecords = { admin: { id: adminId, ...DEMO_USERS[0] } };
    for (const user of DEMO_USERS.slice(1)) {
      const hash = await hashPassword(user.password);
      const id = insertUser(db, user, hash, createdAt);
      userIds[user.key] = id;
      userRecords[user.key] = { id, ...user };
    }

    const postIds = {};
    const postRecords = {};
    for (const post of DEMO_POSTS) {
      const ts = minutesAgo(post.age);
      const result = db
        .prepare(
          `INSERT INTO posts
            (author_id, title, body_md, visibility, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(userIds[post.author], post.title, post.body, post.visibility, ts, ts);
      const postId = Number(result.lastInsertRowid);
      postIds[post.key] = postId;
      postRecords[post.key] = { ...post, id: postId, ts };
      for (const tagName of post.tags) {
        db.prepare('INSERT OR IGNORE INTO tags (name, created_at) VALUES (?, ?)').run(
          tagName,
          createdAt,
        );
        const tag = db.prepare('SELECT id FROM tags WHERE name = ? COLLATE NOCASE').get(tagName);
        db.prepare('INSERT OR IGNORE INTO post_tags (post_id, tag_id) VALUES (?, ?)').run(
          postId,
          tag.id,
        );
      }
    }

    const voterKeys = ['linwan', 'physics', 'orange', 'north40', 'shop', 'observer', 'admin'];
    const votePlan = {
      lunch: { likes: 6, bookmarks: 4, downvotes: 0 },
      raindrop: { likes: 5, bookmarks: 3, downvotes: 0 },
      track: { likes: 5, bookmarks: 2, downvotes: 0 },
      canteen3: { likes: 3, bookmarks: 1, downvotes: 1 },
      meteor: { likes: 6, bookmarks: 5, downvotes: 0 },
      library: { likes: 2, bookmarks: 1, downvotes: 0 },
      rules: { likes: 4, bookmarks: 2, downvotes: 0 },
      'private-note': { likes: 0, bookmarks: 0, downvotes: 0 },
    };
    let voterOffset = 0;
    for (const post of DEMO_POSTS) {
      const plan = votePlan[post.key];
      const candidates = voterKeys.filter((key) => key !== post.author);
      for (let i = 0; i < plan.likes && i < candidates.length; i += 1) {
        const key = candidates[(voterOffset + i) % candidates.length];
        db.prepare(
          'INSERT OR IGNORE INTO votes (user_id, post_id, value, created_at) VALUES (?, ?, 1, ?)',
        ).run(userIds[key], postIds[post.key], minutesAgo(Math.max(1, post.age - 20 - i)));
      }
      for (let i = 0; i < plan.downvotes; i += 1) {
        const key = candidates[(voterOffset + plan.likes + i) % candidates.length];
        db.prepare(
          'INSERT OR IGNORE INTO votes (user_id, post_id, value, created_at) VALUES (?, ?, -1, ?)',
        ).run(userIds[key], postIds[post.key], minutesAgo(Math.max(1, post.age - 30 - i)));
      }
      for (let i = 0; i < plan.bookmarks; i += 1) {
        const key = candidates[(voterOffset + i + 2) % candidates.length];
        db.prepare(
          'INSERT OR IGNORE INTO bookmarks (user_id, post_id, created_at) VALUES (?, ?, ?)',
        ).run(userIds[key], postIds[post.key], minutesAgo(Math.max(1, post.age - 10 - i)));
      }
      voterOffset += 1;
    }

    const commentIds = {};
    for (const comment of DEMO_COMMENTS) {
      const parentId = comment.parent ? commentIds[comment.parent] : null;
      const ts = minutesAgo(comment.age);
      const result = db
        .prepare(
          `INSERT INTO comments
            (post_id, author_id, parent_id, body_md, visibility, created_at)
           VALUES (?, ?, ?, ?, 'public', ?)`,
        )
        .run(postIds[comment.post], userIds[comment.author], parentId, comment.body, ts);
      commentIds[comment.key] = Number(result.lastInsertRowid);
    }

    const reportTarget = postRecords.canteen3;
    const report = db
      .prepare(
        `INSERT INTO reports
          (reporter_id, target_type, target_id, reason_type, detail, target_title, target_excerpt,
           target_author_name, status, created_at)
         VALUES (?, 'post', ?, 'advertising', ?, ?, ?, ?, 'pending', ?)`,
      )
      .run(
        userIds.north40,
        reportTarget.id,
        '这篇测评里出现了比较明显的店铺推广话术，而且把价格和分量写得很像广告。想请管理员核实一下是否为软广。',
        reportTarget.title,
        excerptMarkdown(reportTarget.body),
        userRecords.orange.nickname,
        minutesAgo(75),
      );

    addLog(
      db,
      userRecords.linwan,
      'user.login',
      'session',
      null,
      { method: 'password' },
      minutesAgo(150),
    );
    addLog(
      db,
      userRecords.linwan,
      'post.create',
      'post',
      postIds.lunch,
      { title: '在十一，如何优雅地吃完一顿午饭？', visibility: 'public' },
      minutesAgo(130),
    );
    addLog(
      db,
      userRecords.physics,
      'comment.create',
      'comment',
      commentIds.c1,
      { postId: postIds.lunch, excerpt: excerptMarkdown(DEMO_COMMENTS[0].body, 60) },
      minutesAgo(118),
    );
    addLog(
      db,
      userRecords.orange,
      'post.vote_like',
      'post',
      postIds.meteor,
      { title: '周五 19:00，操场东侧，双子座流星雨观测搭子招募' },
      minutesAgo(100),
    );
    addLog(
      db,
      userRecords.north40,
      'report.create',
      'post',
      reportTarget.id,
      { reasonType: 'advertising', reportId: Number(report.lastInsertRowid) },
      minutesAgo(75),
    );
    addLog(
      db,
      userRecords.observer,
      'post.create',
      'post',
      postIds.meteor,
      { title: '周五 19:00，操场东侧，双子座流星雨观测搭子招募', visibility: 'public' },
      minutesAgo(190),
    );
    addLog(
      db,
      userRecords.admin,
      'user.login',
      'session',
      null,
      { method: 'password', area: 'admin' },
      minutesAgo(30),
    );

    db.prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)').run(
      'seed_version',
      '2.0',
    );
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
