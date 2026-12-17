import { DrugHospitalWorkspace } from './ProcurementWorkspace';

/** 供应商按真实医院授权回查验收，院内确认和库存写入由SPD-Z办理。 */
export default function AcceptanceManagement({ permissions, ownerKey }: { permissions: string[]; ownerKey: string }) {
  return <DrugHospitalWorkspace permissions={permissions} ownerKey={ownerKey} mode="acceptance" />;
}
