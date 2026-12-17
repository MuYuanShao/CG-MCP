import MasterManagement from './masterdata/MasterManagement';
export default function HospitalManagement({permissions=[],ownerKey=''}:{permissions?:string[];ownerKey?:string}){return <MasterManagement key={ownerKey} kind="hospital" permissions={permissions} ownerKey={ownerKey}/>;}
