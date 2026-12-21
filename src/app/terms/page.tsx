import type {Metadata} from "next";
import TermsOfService from "@/components/TermsOfService";

export const metadata: Metadata = {
    title: "Terms of Service – allchat",
    description: "The terms that apply when you use allchat.",
};

export default function TermsPage() {
    return <TermsOfService/>;
}
