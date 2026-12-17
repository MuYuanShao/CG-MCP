import MasterManagement from './masterdata/MasterManagement';
export default function SupplierManagement({permissions=[],ownerKey=''}:{permissions?:string[];ownerKey?:string}){return <MasterManagement key={ownerKey} kind="supplier" permissions={permissions} ownerKey={ownerKey}/>;}
