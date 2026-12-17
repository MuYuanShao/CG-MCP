import HospitalEnumSelect from './HospitalEnumSelect';
import { hospitalInstitutionTypes, provinces } from './hospitalOptions';
import type { MasterIdentity } from '../../services/masterData';
import { verificationLabels } from '../../services/masterData';
import { Input } from '../ui/input';

// 两类主档共用核验展示，医保编码、信用代码不与内部编号混用。
export default function MasterIdentityFields({kind,value,onChange,disabled=false,identityLocked=false}:{kind:'hospital'|'supplier';value:MasterIdentity;onChange:(v:MasterIdentity)=>void;disabled?:boolean;identityLocked?:boolean}){
 const fields:[keyof MasterIdentity,string][]=kind==='hospital'?[['insuranceCode','医保机构编码'],['registrationNumber','执业登记号'],['creditCode','统一社会信用代码'],['province','省份'],['district','区县'],['address','地址'],['institutionType','医疗机构类别']]:[['creditCode',value.testInstitution?'测试企业标识':'统一社会信用代码'],['legalPerson','法定代表人'],['address','注册地址'],['businessScope','经营范围'],['deliveryRegion','企业配送范围']];
 return <fieldset disabled={disabled} className="border rounded p-3 space-y-3"><legend>{kind==='hospital'?'官方身份与核验':'企业身份资料'}</legend><div className="grid grid-cols-2 gap-3">{fields.map(([key,label])=><label key={key} className="text-sm">{label}{(key==='deliveryRegion'||key==='businessScope')&&'（选填）'}{key==='province'||key==='institutionType'
  ?<HospitalEnumSelect label={label} value={value[key]??''} options={key==='province'?provinces:hospitalInstitutionTypes} onChange={selected=>onChange({...value,[key]:selected})}/>
  :<Input disabled={kind==='supplier'&&identityLocked&&(key==='legalPerson'||key==='creditCode')} aria-label={label} value={String(value[key as keyof MasterIdentity]??'')} maxLength={key.endsWith('Code')||key==='registrationNumber'?64:500} onChange={e=>onChange({...value,[key]:e.target.value})}/>}</label>)}
 <label>{kind==='hospital'?'联调医院':'测试供应商'}<input type="checkbox" aria-label={kind==='hospital'?'联调医院':'测试供应商'} checked={!!value.testInstitution} onChange={e=>onChange({...value,testInstitution:e.target.checked,verificationStatus:'UNVERIFIED'})}/><span className="block text-xs text-muted-foreground">仅明确标记的测试机构可例外，须填写测试说明；不能作为官方已核验机构。</span></label>
 {kind==='hospital'&&<><label>核验状态<select aria-label="核验状态" className="block border rounded p-2 w-full" value={value.verificationStatus??'UNVERIFIED'} onChange={e=>onChange({...value,verificationStatus:e.target.value as MasterIdentity['verificationStatus']})}>{Object.entries(verificationLabels).map(([code,label])=><option key={code} value={code}>{label}</option>)}</select></label>
 <label>官网核验链接<Input aria-label="官网核验链接" type="url" value={value.verificationSource??''} onChange={e=>onChange({...value,verificationSource:e.target.value})}/></label></>}{(value.testInstitution||kind==='hospital')&&<label>{value.testInstitution?'测试说明（至少10字）':'核验依据'}<Input aria-label={value.testInstitution?'测试说明':'核验依据'} value={value.verificationNote??''} maxLength={500} onChange={e=>onChange({...value,verificationNote:e.target.value})}/></label>}
 </div><p className="text-xs text-muted-foreground">正式{kind==='hospital'?'医院以医保机构编码':'供应商以统一社会信用代码'}唯一识别，编码必填。格式校验不代表官网核验成功；核验由管理员根据政府官网实际查询结果确认。</p><a className="text-sm text-blue-600 underline" href={kind==='hospital'?'https://code.nhsa.gov.cn/':'https://www.gsxt.gov.cn/index.html'} target="_blank" rel="noreferrer">前往{kind==='hospital'?'国家医保局编码查询':'国家企业信用信息公示系统'}核对</a></fieldset>;
}
