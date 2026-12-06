export const brandName = 'MNR Enterprises';

export function Brand() {
  return (
    <span className="brand">
      <img className="brand-mark" src="/mnr-mark.png" alt="" width={40} height={40} />
      <span>{brandName}</span>
    </span>
  );
}
