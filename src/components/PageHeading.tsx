import React from 'react';
export function PageHeading({kicker,title,description,children}:{kicker:string;title:string;description:string;children?:React.ReactNode}){
  return <div className="page-heading"><div><span className="eyebrow">{kicker}</span><h1>{title}</h1><p>{description}</p></div>{children}</div>;
}
