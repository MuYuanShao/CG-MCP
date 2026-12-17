import {afterEach,it,expect,vi} from 'vitest';
import '@testing-library/jest-dom/vitest';
import {render,screen,fireEvent,cleanup} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import DrugDraftFields from './DrugDraftFields';
import {getDrugMetadata} from '../../services/drugRemote';
vi.mock('../../services/drugRemote',()=>({getDrugMetadata:vi.fn()}));
afterEach(cleanup);
it('keeps domain defaults, explicit null and false distinct and sends exact decimal text',async()=>{
 vi.mocked(getDrugMetadata).mockResolvedValue({dosageForms:[],productCategories:[],draftFields:[{name:'splitPolicy',type:'SplitPolicy',values:['MANUAL','AUTO'],defaultValue:'MANUAL'},{name:'vbp',type:'Boolean',nullable:false,defaultValue:false},{name:'referencePreparation',type:'Boolean',nullable:true,defaultValue:false},{name:'listingPricePrep',type:'BigDecimal',integerDigits:8,fraction:4,minimum:'0'},{name:'minPackageQty',type:'Integer',maximum:2147483647}]});
 const change=vi.fn();render(<QueryClientProvider client={new QueryClient()}><DrugDraftFields instance="hospital" ownerKey="supplier" value={{referencePreparation:null}} onChange={change}/></QueryClientProvider>);
 await screen.findByLabelText('拆零策略');expect(screen.getByLabelText('拆零策略')).toHaveValue('MANUAL');expect(screen.getByLabelText('参比制剂')).toHaveValue('');expect(screen.getByLabelText('集采中选')).toHaveValue('false');expect(screen.getByLabelText('集采中选').querySelector('option[value=""]')).toBeNull();
 const price=screen.getByLabelText('挂网价（制剂）');expect(price).toHaveAttribute('step','0.0001');expect(price).toHaveAttribute('max','99999999.9999');fireEvent.change(price,{target:{value:'0.1000'}});expect(change).toHaveBeenLastCalledWith({referencePreparation:null,listingPricePrep:'0.1000'});
 expect(screen.getByLabelText('最小包装数量')).toHaveAttribute('max','2147483647');
});
