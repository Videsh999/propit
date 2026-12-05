import { DeveloperMediaWorkspace } from "../media/workspace";

export const metadata = { title:"Developer documents",robots:{index:false,follow:false} };

export default function DeveloperDocumentsPage({searchParams}:{
  searchParams:Promise<Record<string,string|string[]|undefined>>;
}) {
  return <DeveloperMediaWorkspace searchParams={searchParams} documents/>;
}
