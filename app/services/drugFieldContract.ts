export type DrugFieldDescriptor = {
  name:string;type:string;required?:boolean;maxLength?:number;integerDigits?:number;fraction?:number;
  minimum?:string;maximum?:number;format?:string;values?:string[];dictionaryType?:string;wireTypes?:string[];
  nullable?:boolean;defaultValue?:unknown;defaultFrom?:string;
};
export type DrugFieldMetadata = {
  draftFields:DrugFieldDescriptor[];contractVersion?:string;dictionaryVersion?:string;catalogTimeZone?:string;
  catalogFields?:{name:string;type:string;writable?:boolean;exportable?:boolean;maxLength?:number;precision?:number;fraction?:number;nullable?:boolean;wireTypes?:string[];format?:string}[];
  codeMappingFields?:{name:string;type:string;writable:boolean}[];
  codeMappingHistoryFields?:{name:string;type:string;writable:boolean}[];
  dictionaries?:Record<string,string[]>;
  productCategoryOptions?:{code:string;label:string;enabled?:boolean}[];
  draftProductCategoryOptions?:{code:string;label:string}[];
};
export function fieldInputConstraints(field:DrugFieldDescriptor){
 const max=field.maximum??(field.integerDigits?`${'9'.repeat(field.integerDigits)}${field.fraction?`.${'9'.repeat(field.fraction)}`:''}`:undefined);
 return {required:field.required,maxLength:field.maxLength,min:field.minimum??(field.type==='Integer'?1:field.type==='BigDecimal'?0:undefined),max,step:field.type==='Integer'?1:field.type==='BigDecimal'?(field.fraction?`0.${'0'.repeat(field.fraction-1)}1`:'0.01'):undefined};
}
// 比较十进制文本的数值含义，不转浮点，也不把编码字符串当金额处理。
function decimalKey(value:unknown):string|null{
 if(typeof value!=='string'&&typeof value!=='number')return null;
 const parts=String(value).match(/^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/);if(!parts)return null;
 const fraction=parts[3]??'',exponent=Number(parts[4]??0);if(!Number.isSafeInteger(exponent))return null;
 let digits=(parts[2]+fraction).replace(/^0+/,'');if(!digits)return '0';const zeros=digits.length-digits.replace(/0+$/,'').length;digits=digits.slice(0,digits.length-zeros);
 return `${parts[1]}${digits}e${exponent-fraction.length+zeros}`;
}
export function sameDrugFieldValue(type:string|undefined,left:unknown,right:unknown){
 if(type==='BigDecimal'&&left!=null&&right!=null){const a=decimalKey(left),b=decimalKey(right);if(a!==null&&b!==null)return a===b;}
 return JSON.stringify(left)===JSON.stringify(right);
}
