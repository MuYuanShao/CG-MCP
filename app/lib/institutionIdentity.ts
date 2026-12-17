import { z } from 'zod';
import type { MasterIdentity } from '../services/masterData';

export type InstitutionKind = 'hospital' | 'supplier';
export const normalizeInstitutionCode = (value?: string | null) => (value ?? '').trim().toUpperCase();
const creditCharacters = '0123456789ABCDEFGHJKLMNPQRTUWXY';
const creditWeights = [1, 3, 9, 27, 19, 26, 16, 17, 20, 29, 25, 13, 8, 24, 10, 30, 28];

export function validCreditCode(code: string) {
  if (!/^[0-9ABCDEFGHJKLMNPQRTUWXY]{18}$/.test(code)) return false;
  const sum = creditWeights.reduce((total, weight, i) => total + creditCharacters.indexOf(code[i]!) * weight, 0);
  return creditCharacters[(31 - sum % 31) % 31] === code[17];
}

export function officialInstitutionCode(kind: InstitutionKind, identity?: MasterIdentity) {
  return normalizeInstitutionCode(kind === 'hospital' ? identity?.insuranceCode : identity?.creditCode);
}

export function displayInstitutionCode(kind: InstitutionKind, row: { code: string; identity?: MasterIdentity }) {
  if (row.identity?.testInstitution) return `测试：${row.code}`;
  const code = officialInstitutionCode(kind, row.identity);
  return (kind === 'hospital' ? /^H\d{11}$/.test(code) : validCreditCode(code)) ? code : '待补充机构编码';
}

const schema = z.object({ name: z.string().trim().min(1, '请填写机构名称'), identity: z.object({
  insuranceCode: z.string().nullish(), creditCode: z.string().nullish(),
  testInstitution: z.boolean().nullish(), verificationNote: z.string().nullish(), verificationStatus: z.string().nullish(),
}).passthrough() });

export function institutionValidationError(kind: InstitutionKind, value: { name: string; identity: MasterIdentity }): string | undefined {
  const result = schema.safeParse(value);
  if (!result.success) return result.error.issues[0]?.message;
  const { name, identity } = result.data;
  if (identity.testInstitution) {
    if (!/测试|联调|test/i.test(name)) return '测试机构名称须包含“测试”“联调”或“test”标识';
    if ((identity.verificationNote ?? '').trim().length < 10) return '请填写至少10字的测试说明';
    if (identity.verificationStatus !== 'UNVERIFIED') return '测试机构只能保持待核验状态';
    if (kind === 'hospital' && normalizeInstitutionCode(identity.insuranceCode)) return '测试医院不能填写虚构的医保机构编码';
    return;
  }
  const code = normalizeInstitutionCode(kind === 'hospital' ? identity.insuranceCode : identity.creditCode);
  if (!code) return kind === 'hospital' ? '请填写医保机构编码，正式医院不能使用内部编号代替' : '请填写统一社会信用代码，正式供应商不能使用内部编号代替';
  if (kind === 'hospital' && !/^H\d{11}$/.test(code)) return '医保机构编码须为H加11位数字，请按国家医保局查询结果填写';
  if (kind === 'supplier' && !validCreditCode(code)) return '统一社会信用代码须为18位且校验位正确，请核对营业执照';
}
