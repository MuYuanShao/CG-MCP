type Props = {
  label: string;
  value: string;
  options: readonly string[];
  onChange: (value: string) => void;
};

export default function HospitalEnumSelect({ label, value, options, onChange }: Props) {
  return (
    <select
      aria-label={label}
      className="block w-full rounded border p-2"
      value={value}
      onChange={event => onChange(event.target.value)}
    >
      <option value="">请选择</option>
      {value && !options.includes(value) && <option value={value}>{value}</option>}
      {options.map(option => <option key={option} value={option}>{option}</option>)}
    </select>
  );
}
