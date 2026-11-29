import { z } from 'zod';

export const Email = z.string().trim().toLowerCase().email().max(200);
export const Password = z.string().min(8, 'Password must be at least 8 characters').max(128);
export const PkPhone = z
  .string()
  .trim()
  .regex(/^(\+92|0)3\d{9}$/, 'Use a Pakistani mobile number like 03001234567')
  .optional();

export const LoginDto = z.object({ email: Email, password: z.string().min(1).max(128) });
export type LoginDto = z.infer<typeof LoginDto>;

export const RefreshDto = z.object({ refreshToken: z.string().min(20).max(200) });
export type RefreshDto = z.infer<typeof RefreshDto>;

export const SignupDto = z.object({
  restaurantName: z.string().trim().min(2).max(100),
  ownerName: z.string().trim().min(2).max(100),
  email: Email,
  password: Password,
  phone: PkPhone,
  planId: z.string().uuid().optional(), // default: cheapest active plan
});
export type SignupDto = z.infer<typeof SignupDto>;

export const ChangePasswordDto = z.object({ currentPassword: z.string().min(1).max(128), newPassword: Password });
export type ChangePasswordDto = z.infer<typeof ChangePasswordDto>;
