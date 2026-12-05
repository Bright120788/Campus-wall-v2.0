import { z } from 'zod';
import { ApiError } from './errors.js';

const trimmed = (min, max, label) =>
  z
    .string({ error: `${label}格式不正确或为空` })
    .trim()
    .min(min, `${label}至少需要 ${min} 个字符`)
    .max(max, `${label}最多 ${max} 个字符`);

const studentId = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9]{4,20}$/, '学号应为 4–20 位数字或字母');

const nickname = trimmed(2, 20, '昵称').refine(
  (value) => !/[\u0000-\u001f\u007f<>]/.test(value),
  '昵称包含不可用字符',
);

const password = z
  .string()
  .min(8, '密码至少需要 8 个字符')
  .max(128, '密码不能超过 128 个字符');

const email = z
  .string()
  .trim()
  .email('请输入有效的邮箱地址')
  .max(120, '邮箱地址过长');

export const precheckSchema = z.object({
  studentId,
  realName: trimmed(1, 40, '姓名'),
  nickname,
});

export const registerSchema = z
  .object({
    studentId,
    realName: trimmed(1, 40, '姓名'),
    nickname,
    password,
    confirmPassword: z.string().max(128),
    email: z.union([z.literal(''), email]).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.password !== data.confirmPassword) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['confirmPassword'],
        message: '两次输入的密码不一致',
      });
    }
  });

export const loginSchema = z.object({
  nickname: trimmed(1, 40, '昵称'),
  password: z.string().min(1, '请输入密码').max(128),
  remember: z.boolean().default(false),
});

export const emailSendSchema = z.object({ email });

export const emailVerifySchema = z.object({
  email,
  remember: z.boolean().default(false),
  code: z.string().trim().regex(/^\d{6}$/, '请输入 6 位数字验证码'),
});

export const draftTokenSchema = z.object({
  draftToken: z.string().min(20).max(200),
});

export const registerVerifySchema = draftTokenSchema.extend({
  code: z.string().trim().regex(/^\d{6}$/, '请输入 6 位数字验证码'),
});

export const postSchema = z.object({
  title: trimmed(2, 100, '标题'),
  body: trimmed(1, 30_000, '正文'),
  visibility: z.enum(['public', 'private']).default('public'),
  tags: z.array(z.string().trim().min(1).max(16)).max(5, '最多选择 5 个标签').default([]),
});

export const commentSchema = z.object({
  body: trimmed(1, 5000, '评论'),
  parentId: z.number().int().positive().nullable().optional(),
});

const reasonType = z.enum([
  'harassment',
  'privacy',
  'misinformation',
  'advertising',
  'inappropriate',
  'spam',
  'other',
]);

export const reportSchema = z.object({
  reasonType,
  detail: trimmed(5, 1000, '举报说明'),
  imageIds: z.array(z.string().min(8).max(80)).max(3).default([]),
});

export const adminStudentSchema = z.object({
  studentId,
  name: trimmed(1, 40, '姓名'),
});

export const adminImportSchema = z.object({
  content: z.string().min(1, '文件内容为空').max(800_000, '文件过大，请拆分后导入'),
  format: z.enum(['csv', 'txt']).default('csv'),
});

export const adminModerationSchema = z.object({
  action: z.enum(['delete', 'self_only', 'none']),
  note: z.string().trim().max(500).optional().default(''),
  reportId: z.number().int().positive().optional(),
});

export const adminUserUpdateSchema = z
  .object({
    status: z.enum(['active', 'muted', 'banned']).optional(),
    role: z.enum(['user', 'admin']).optional(),
  })
  .refine((data) => data.status !== undefined || data.role !== undefined, {
    message: '没有需要更新的内容',
  });

export const adminAppealSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  note: z.string().trim().max(500).optional().default(''),
});

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, '请输入当前密码').max(128),
    newPassword: password,
    confirmPassword: z.string(),
  })
  .superRefine((data, ctx) => {
    if (data.newPassword !== data.confirmPassword) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['confirmPassword'],
        message: '两次输入的新密码不一致',
      });
    }
  });

export function validate(schema, value) {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const fields = Object.create(null);
  for (const issue of parsed.error.issues) {
    const key = issue.path.join('.') || '_';
    if (!fields[key]) fields[key] = issue.message;
  }
  throw new ApiError(422, 'VALIDATION_ERROR', '请检查填写的内容。', { fields });
}
