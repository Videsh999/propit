import { DeveloperMediaWorkspace } from "./workspace";

export const metadata = { title:"Developer media",robots:{index:false,follow:false} };

export default function DeveloperMediaPage({searchParams}:{
  searchParams:Promise<Record<string,string|string[]|undefined>>;
}) {
  return <DeveloperMediaWorkspace searchParams={searchParams}/>;
}
