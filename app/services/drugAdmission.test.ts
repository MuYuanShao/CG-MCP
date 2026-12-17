import {beforeEach,expect,it,vi} from 'vitest';
import {requestJson} from '../lib/api';
import {getDrugAdmission} from './drugRemote';
vi.mock('../lib/api',()=>({requestJson:vi.fn()}));
const report=()=>({drugId:'9007199254740993',allPassed:false,hasWarnings:false,checkedAt:'2026-11-26T12:00:00+08:00',includesOrderChecks:false,checks:[{code:'SCOPE',name:'品种经营范围校验',passed:false,level:'hard',detail:'待院方核验',action:'HOSPITAL_SCOPE_REVIEW',responsibility:'院方核验'}]});
beforeEach(()=>vi.resetAllMocks());
it('preserves large identifiers and current hard-block details',async()=>{vi.mocked(requestJson).mockResolvedValue({data:report()} as never);expect((await getDrugAdmission('hospital','9007199254740993')).checks[0]!.detail).toBe('待院方核验');});
it.each(['empty','wrongDrug','falsePass','falseWarning','unknownLevel','orderReport','badDate'])('rejects invalid qualification responses: %s',async scenario=>{const data=report();switch(scenario){case 'empty':data.checks=[];break;case 'wrongDrug':data.drugId='3';break;case 'falsePass':data.allPassed=true;break;case 'falseWarning':data.hasWarnings=true;break;case 'unknownLevel':data.checks[0]!.level='unknown';break;case 'orderReport':data.includesOrderChecks=true;break;case 'badDate':data.checkedAt='';break;}vi.mocked(requestJson).mockResolvedValue({data} as never);await expect(getDrugAdmission('hospital','9007199254740993')).rejects.toThrow('核验响应不完整');});
