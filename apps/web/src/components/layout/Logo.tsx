import { Link } from "react-router";
import { LogoMark } from "./LogoMark";

export function Logo() {
  return (
    <Link to="/swap" className="flex items-center gap-2.5" aria-label="Aether home">
      <LogoMark />
    </Link>
  );
}
