import { createRoot } from "react-dom/client";
import { SidePanel } from "../../components/SidePanel";
import "../../lib/ui/base.css";

const container = document.getElementById("root");
if (!container) throw new Error("Hauscope panel: #root not found");
createRoot(container).render(<SidePanel />);
