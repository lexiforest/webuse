export function SettingsCheckbox(props: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return <label class="flex items-center gap-2">
    <input type="checkbox" checked={props.checked} disabled={props.disabled}
      onChange={event => {
        const next = event.currentTarget.checked;
        // Show the last confirmed value until the server accepts the change.
        event.currentTarget.checked = props.checked;
        props.onChange(next);
      }} />
    {props.label}
  </label>;
}
