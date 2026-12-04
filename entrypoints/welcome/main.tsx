import { createRoot } from "react-dom/client";
import { Welcome } from "../../components/Welcome";
import "../../lib/ui/base.css";

const container = document.getElementById("root");
if (!container) throw new Error("Hauscope welcome: #root not found");
createRoot(container).render(<Welcome />);
